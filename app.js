import { firebaseConfig, EVENT_ID } from "./config.js";

// Firebase 설정이 없으면 이 브라우저에만 저장하는 "미리보기 모드"로 동작
const configured = !!firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("YOUR");
const store = configured
  ? {
      ...(await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js")),
      ...(await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js")),
    }
  : await import("./demo-store.js");
const {
  initializeApp, getFirestore, collection, doc, addDoc, deleteDoc, getDocs, onSnapshot,
  runTransaction, deleteField,
} = store;

const $ = (id) => document.getElementById(id);
const MIN_PEOPLE = 6;

/* ---------------- 공통 UI ---------------- */
document.querySelectorAll("[data-close]").forEach((b) =>
  b.addEventListener("click", () => b.closest("dialog").close())
);
$("inviteBtn").onclick = () => $("inviteDlg").showModal();

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

function setBusy(btn, busy, label) {
  if (busy) { btn.dataset.label = btn.textContent; btn.textContent = label || "잠시만…"; }
  else if (btn.dataset.label) btn.textContent = btn.dataset.label;
  btn.disabled = busy;
}

/* ---------------- 암호화 (WebCrypto) ----------------
 * 등록할 때 각자 RSA 키쌍을 만들고, 개인키는 본인 비밀번호로 암호화해서 저장.
 * 뽑기할 때 "내 마니또 id"를 내 공개키로 암호화해 저장 → 내 비밀번호로만 열 수 있음.
 */
const te = new TextEncoder();
const td = new TextDecoder();
const b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };

async function deriveKey(pw, salt) {
  const base = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 200000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}

async function createKeys(pw) {
  const kp = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true, ["encrypt", "decrypt"]
  );
  const spki = await crypto.subtle.exportKey("spki", kp.publicKey);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", kp.privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pw, salt);
  const encPriv = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, pkcs8);
  return { publicKey: b64(spki), encPrivateKey: b64(encPriv), salt: b64(salt), iv: b64(iv) };
}

/** 비밀번호가 맞으면 개인키, 틀리면 null */
async function unlock(p, pw) {
  const key = await deriveKey(pw, unb64(p.salt));
  let pkcs8;
  try {
    pkcs8 = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p.iv) }, key, unb64(p.encPrivateKey));
  } catch {
    return null;
  }
  return crypto.subtle.importKey("pkcs8", pkcs8, RSA, false, ["decrypt"]);
}

async function encryptFor(p, text) {
  const pub = await crypto.subtle.importKey("spki", unb64(p.publicKey), RSA, false, ["encrypt"]);
  return b64(await crypto.subtle.encrypt(RSA, pub, te.encode(text)));
}

async function decryptWith(priv, data) {
  return td.decode(await crypto.subtle.decrypt(RSA, priv, unb64(data)));
}

/* ---------------- 사진 리사이즈 ---------------- */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("이미지를 열 수 없어요")); };
    img.src = url;
  });
}

async function toSquareJpeg(file, size = 360) {
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return c.toDataURL("image/jpeg", 0.82);
}

const safePhoto = (src) => (typeof src === "string" && src.startsWith("data:image/") ? src : "assets/rani.jpg");

/* ---------------- 시작 ---------------- */
if (!window.isSecureContext || !crypto.subtle) {
  $("setupNotice").classList.remove("hidden");
  $("setupNotice").innerHTML = "<b>🔒 https 주소에서 열어주세요</b><p>GitHub Pages 주소(https://…)로 접속해야 동작해요.</p>";
} else {
  if (!configured) $("setupNotice").classList.remove("hidden");
  start();
}

function start() {
  const db = getFirestore(initializeApp(firebaseConfig));
  const stateRef = doc(db, "events", EVENT_ID);
  const peopleCol = collection(db, "events", EVENT_ID, "participants");

  let people = [];
  let drawn = false;
  let loaded = { people: false, state: false };

  $("app").classList.remove("hidden");

  onSnapshot(peopleCol, (snap) => {
    people = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    loaded.people = true;
    render();
  }, (e) => fail(e));

  onSnapshot(stateRef, (snap) => {
    drawn = !!(snap.exists() && snap.data().drawn);
    loaded.state = true;
    render();
  }, (e) => fail(e));

  function fail(e) {
    console.error(e);
    $("status").textContent = "⚠️ 데이터를 불러오지 못했어요. Firebase 설정/규칙을 확인해 주세요.";
  }

  /* ---------- 화면 그리기 ---------- */
  function render() {
    if (!loaded.people || !loaded.state) return;
    const grid = $("grid");
    grid.innerHTML = "";

    people.forEach((p, i) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "card";
      btn.style.setProperty("--tilt", `${[-3, 2, -1.5, 3, -2.5, 1.5][i % 6]}deg`);
      const pol = document.createElement("span");
      pol.className = "polaroid";
      const img = document.createElement("img");
      img.src = safePhoto(p.photo);
      img.alt = "";
      img.loading = "lazy";
      pol.appendChild(img);
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = p.nickname;
      btn.append(pol, name);
      btn.onclick = () => openPassword(p);
      li.appendChild(btn);
      grid.appendChild(li);
    });

    if (!drawn) {
      const li = document.createElement("li");
      const add = document.createElement("button");
      add.type = "button";
      add.className = "card add";
      add.innerHTML = '<span class="polaroid"><span class="plus">＋</span></span><span class="name">나도 참여하기</span>';
      add.onclick = openRegister;
      li.appendChild(add);
      grid.appendChild(li);
    }

    const n = people.length;
    if (drawn) {
      $("status").innerHTML = `🎉 <b>마니또 뽑기 완료!</b><br>내 사진을 눌러 비밀번호를 입력하면 마니또를 볼 수 있어요`;
      $("drawBtn").classList.add("hidden");
      $("drawHint").textContent = "";
      $("resetBtn").classList.remove("hidden");
    } else {
      $("status").innerHTML = n
        ? `🎄 지금까지 <b>${n}명</b> 참여했어요`
        : `🎄 첫 번째로 참여해 보세요!`;
      $("drawBtn").classList.remove("hidden");
      $("drawBtn").disabled = n < MIN_PEOPLE;
      $("drawHint").textContent = n < MIN_PEOPLE
        ? `${MIN_PEOPLE}명 이상 모이면 뽑을 수 있어요`
        : "모두 등록했는지 확인하고 눌러주세요! 뽑은 뒤엔 등록이 닫혀요.";
      $("resetBtn").classList.add("hidden");
    }
  }

  /* ---------- 등록 ---------- */
  let photoData = null;

  function openRegister() {
    if (drawn) return toast("이미 뽑기가 끝났어요 🎁");
    $("registerForm").reset();
    photoData = null;
    $("photoPreview").removeAttribute("src");
    $("photoPh").classList.remove("hidden");
    $("registerErr").textContent = "";
    $("registerDlg").showModal();
  }

  $("photoInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      photoData = await toSquareJpeg(file);
      $("photoPreview").src = photoData;
      $("photoPh").classList.add("hidden");
      $("registerErr").textContent = "";
    } catch {
      photoData = null;
      $("registerErr").textContent = "이 사진은 열 수 없어요. 다른 사진(JPG/PNG)을 골라주세요.";
    }
  });

  $("registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("registerErr");
    const nickname = $("nickInput").value.trim();
    const pw = $("pwInput").value;
    if (!photoData) return (err.textContent = "사진을 골라주세요 📷");
    if (!nickname) return (err.textContent = "닉네임을 입력해 주세요");
    if (people.some((p) => p.nickname.toLowerCase() === nickname.toLowerCase()))
      return (err.textContent = "이미 있는 닉네임이에요. 다른 이름을 써주세요!");
    if (pw.length < 4) return (err.textContent = "비밀번호는 4자 이상이에요");
    if (pw !== $("pw2Input").value) return (err.textContent = "비밀번호 확인이 달라요");
    if (drawn) return (err.textContent = "이미 뽑기가 끝났어요");

    const btn = $("registerSubmit");
    setBusy(btn, true, "포장 중… 🎁");
    try {
      const keys = await createKeys(pw);
      await addDoc(peopleCol, { nickname, photo: photoData, createdAt: Date.now(), ...keys });
      $("registerDlg").close();
      toast(`${nickname}님 등록 완료! 🎄`);
    } catch (e2) {
      console.error(e2);
      err.textContent = "등록에 실패했어요. 다시 시도해 주세요.";
    } finally {
      setBusy(btn, false);
    }
  });

  /* ---------- 비밀번호 → 마니또 확인 ---------- */
  let current = null;

  function openPassword(p) {
    current = p;
    $("pwForm").reset();
    $("pwErr").textContent = "";
    $("pwPhoto").src = safePhoto(p.photo);
    $("pwTitle").textContent = `${p.nickname}님 맞나요?`;
    $("pwDesc").textContent = drawn
      ? "비밀번호를 입력하면 우리 가족 중 나의 마니또를 알려줄게냥 🐾"
      : "아직 뽑기 전이에요. 비밀번호를 확인하고 등록을 취소할 수도 있어요.";
    $("pwDlg").showModal();
  }

  $("pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const p = people.find((x) => x.id === current?.id);
    if (!p) { $("pwDlg").close(); return toast("등록 정보가 없어요"); }
    const btn = $("pwSubmit");
    setBusy(btn, true, "확인 중…");
    try {
      const priv = await unlock(p, $("pwCheckInput").value);
      if (!priv) { $("pwErr").textContent = "비밀번호가 달라요 🙀"; return; }
      $("pwDlg").close();
      if (drawn) {
        if (!p.encTarget) return showMessage("🙀", "마니또가 없어요", "뽑기 이후에 등록된 것 같아요. 다시 뽑기가 필요해요.");
        const targetId = await decryptWith(priv, p.encTarget);
        const target = people.find((x) => x.id === targetId);
        if (!target) return showMessage("🙀", "마니또를 찾을 수 없어요", "참여자가 삭제된 것 같아요. 다시 뽑기가 필요해요.");
        showReveal(p, target);
      } else {
        showPending(p);
      }
    } catch (e2) {
      console.error(e2);
      $("pwErr").textContent = "확인 중 문제가 생겼어요. 다시 시도해 주세요.";
    } finally {
      setBusy(btn, false);
    }
  });

  function showMessage(emoji, title, text) {
    const box = $("revealBox");
    box.innerHTML = "";
    const big = document.createElement("div");
    big.className = "big-emoji";
    big.textContent = emoji;
    const h = document.createElement("h2");
    h.textContent = title;
    const t = document.createElement("p");
    t.className = "muted";
    t.textContent = text;
    box.append(big, h, t, closeButton());
    $("revealDlg").showModal();
  }

  function closeButton(label = "닫기") {
    const b = document.createElement("button");
    b.className = "btn ghost";
    b.type = "button";
    b.textContent = label;
    b.onclick = () => $("revealDlg").close();
    return b;
  }

  function showPending(p) {
    showMessage("🔐", "비밀번호 확인 완료!", "아직 마니또 뽑기 전이에요. 모두 등록하면 뽑기 버튼을 눌러주세요.");
    const del = document.createElement("button");
    del.className = "link-btn small danger";
    del.type = "button";
    del.textContent = "내 등록 취소하기";
    del.onclick = async () => {
      if (drawn) return toast("이미 뽑기가 끝나서 취소할 수 없어요");
      if (!confirm(`${p.nickname}님의 등록을 취소할까요?`)) return;
      await deleteDoc(doc(peopleCol, p.id));
      $("revealDlg").close();
      toast("등록을 취소했어요");
    };
    $("revealBox").appendChild(del);
  }

  function showReveal(me, target) {
    const box = $("revealBox");
    box.innerHTML = "";

    const gift = document.createElement("button");
    gift.type = "button";
    gift.className = "gift";
    gift.innerHTML = '<span class="gift-emoji">🎁</span><span class="muted">눌러서 열어보기</span>';

    const result = document.createElement("div");
    result.className = "result hidden";
    const lead = document.createElement("p");
    lead.className = "lead";
    lead.textContent = `${me.nickname}님의 마니또는…`;
    const pol = document.createElement("div");
    pol.className = "polaroid big";
    const img = document.createElement("img");
    img.src = safePhoto(target.photo);
    img.alt = "";
    pol.appendChild(img);
    const name = document.createElement("h2");
    name.className = "target-name";
    name.textContent = target.nickname;
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent = "할아버지 생신 겸 크리스마스 기념으로 라니가 시크릿 마니또 이벤트를 준비했다냥 🎂🎄 선물은 2만원 이내로 몰래몰래 준비해 줘! 이번엔 라니가 못 가서 너무 아쉽다옹ㅠㅠ 다음번엔 라니도 꼭 필참하게 해달라냥 🐾 (이 화면은 아무한테도 보여주지 마!)";
    result.append(lead, pol, name, note, closeButton("쉿, 닫기 🤫"));

    gift.onclick = () => {
      gift.classList.add("open");
      setTimeout(() => {
        gift.remove();
        result.classList.remove("hidden");
        confetti();
      }, 650);
    };

    box.append(gift, result);
    $("revealDlg").showModal();
  }

  // 닫으면 결과를 지워서 다음 사람이 보지 못하게
  $("revealDlg").addEventListener("close", () => { $("revealBox").innerHTML = ""; });

  /* ---------- 뽑기 ---------- */
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  $("drawBtn").onclick = async () => {
    const snap = await getDocs(peopleCol);
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (list.length < MIN_PEOPLE) return toast(`${MIN_PEOPLE}명 이상 필요해요`);
    const names = list.map((p) => p.nickname).join(", ");
    if (!confirm(`${list.length}명으로 마니또를 뽑을까요?\n\n${names}\n\n뽑은 뒤에는 더 이상 등록할 수 없어요.`)) return;

    const btn = $("drawBtn");
    setBusy(btn, true, "뽑는 중… 🎲");
    try {
      // 한 바퀴 원으로 이어서 아무도 자기 자신을 뽑지 않게
      const order = shuffle(list);
      const encs = await Promise.all(
        order.map((p, i) => encryptFor(p, order[(i + 1) % order.length].id))
      );
      await runTransaction(db, async (tx) => {
        const s = await tx.get(stateRef);
        if (s.exists() && s.data().drawn) throw new Error("ALREADY");
        order.forEach((p, i) => tx.update(doc(peopleCol, p.id), { encTarget: encs[i] }));
        tx.set(stateRef, { drawn: true, drawnAt: Date.now(), count: order.length });
      });
      confetti();
      toast("마니또 뽑기 완료! 내 사진을 눌러 확인하세요 🎉");
    } catch (e) {
      console.error(e);
      toast(e.message === "ALREADY" ? "이미 누군가 뽑았어요!" : "뽑기에 실패했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(btn, false);
    }
  };

  $("resetBtn").onclick = async () => {
    const answer = prompt("정말 다시 뽑을까요? 지금 결과는 사라지고, 다시 등록할 수 있는 상태로 돌아가요.\n계속하려면 '다시뽑기'라고 입력하세요.");
    if (answer?.replace(/\s/g, "") !== "다시뽑기") return;
    try {
      const snap = await getDocs(peopleCol);
      await runTransaction(db, async (tx) => {
        await tx.get(stateRef);
        snap.docs.forEach((d) => tx.update(d.ref, { encTarget: deleteField() }));
        tx.set(stateRef, { drawn: false });
      });
      toast("초기화했어요. 다시 뽑을 수 있어요!");
    } catch (e) {
      console.error(e);
      toast("초기화에 실패했어요");
    }
  };
}

/* ---------------- 컨페티 ---------------- */
function confetti() {
  const items = ["❄️", "🎄", "⭐", "🎁", "❤️", "🐾"];
  for (let i = 0; i < 28; i++) {
    const s = document.createElement("span");
    s.className = "confetti";
    s.textContent = items[i % items.length];
    s.style.left = Math.random() * 100 + "vw";
    s.style.animationDelay = Math.random() * 0.6 + "s";
    s.style.fontSize = 14 + Math.random() * 16 + "px";
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 3200);
  }
}

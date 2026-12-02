// 미리보기 모드: Firebase 대신 이 브라우저(localStorage)에만 저장하는 가짜 저장소.
// app.js가 쓰는 Firestore 함수들과 같은 이름/모양으로 흉내만 냅니다.
const KEY = "manito-demo";
const listeners = new Set();
const DELETE = { __delete: true };

const load = () => JSON.parse(localStorage.getItem(KEY) || '{"state":null,"people":{}}');
const save = (d) => { localStorage.setItem(KEY, JSON.stringify(d)); notify(); };
const notify = () => listeners.forEach((f) => f());
window.addEventListener("storage", (e) => e.key === KEY && notify()); // 다른 탭과 동기화

function patch(obj, data) {
  for (const [k, v] of Object.entries(data)) {
    if (v && v.__delete) delete obj[k]; else obj[k] = v;
  }
}

function snapOf(ref, d = load()) {
  if (ref.type === "col") {
    return {
      docs: Object.entries(d.people).map(([id, p]) => ({
        id, ref: { type: "person", id }, data: () => ({ ...p }),
      })),
    };
  }
  const v = ref.type === "state" ? d.state : d.people[ref.id];
  return { exists: () => !!v, data: () => (v ? { ...v } : undefined) };
}

export const initializeApp = () => ({});
export const getFirestore = () => ({});
export const deleteField = () => DELETE;
export const collection = () => ({ type: "col" });
export const doc = (parent, ...rest) =>
  parent && parent.type === "col" ? { type: "person", id: rest[0] } : { type: "state" };

export function onSnapshot(ref, cb) {
  const f = () => cb(snapOf(ref));
  listeners.add(f);
  setTimeout(f, 0);
  return () => listeners.delete(f);
}

export async function getDocs(ref) { return snapOf(ref); }

export async function addDoc(_col, data) {
  const d = load();
  const id = Math.random().toString(36).slice(2, 12);
  d.people[id] = data;
  save(d);
  return { id };
}

export async function deleteDoc(ref) {
  const d = load();
  delete d.people[ref.id];
  save(d);
}

export async function runTransaction(_db, fn) {
  const d = load();
  const tx = {
    get: async (ref) => snapOf(ref, d),
    update: (ref, data) => { if (d.people[ref.id]) patch(d.people[ref.id], data); },
    set: (ref, data) => {
      if (ref.type === "state") d.state = { ...data };
      else d.people[ref.id] = { ...data };
    },
  };
  const r = await fn(tx);
  save(d);
  return r;
}

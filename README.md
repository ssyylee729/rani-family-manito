# 🎁 라니네 크리스마스 마니또

친구들이 각자 **닉네임 + 사진 + 비밀번호**로 참여하고, 모두 모이면 **뽑기 버튼** 한 번으로 마니또를 정합니다.
각자 자기 사진을 눌러 비밀번호를 입력해야만 자기 마니또를 볼 수 있어요.

- 아무도 자기 자신을 뽑지 않아요.
- 뽑기 결과는 **각자 비밀번호로 암호화**되어 저장돼요. 뽑기 버튼을 누른 사람도, DB를 열어봐도 다른 사람의 마니또는 알 수 없어요.
- 비밀번호는 복구할 수 없어요. 잊어버리면 → 뽑기 전: 등록 취소 후 다시 등록 / 뽑기 후: "다시 뽑기"

GitHub Pages는 파일만 보여주는 곳이라, 친구들의 등록 정보를 함께 저장할 무료 DB(**Firebase Firestore**)를 하나 연결해야 해요. 10분 정도 걸려요.

---

## 1단계. Firebase 만들기 (무료)

1. https://console.firebase.google.com 접속 → **프로젝트 추가** → 이름 아무거나(예: `rani-manito`) → Google 애널리틱스는 **끄기** → 만들기
2. 왼쪽 메뉴 **빌드 → Firestore Database** → **데이터베이스 만들기**
   - 위치: `asia-northeast3 (Seoul)`
   - **프로덕션 모드**로 시작
3. Firestore 화면의 **규칙** 탭 → 내용을 전부 지우고 이 폴더의 `firestore.rules` 내용을 붙여넣기 → **게시**
   (2027년 1월 31일 이후엔 자동으로 잠겨요)
4. 왼쪽 위 ⚙️ **프로젝트 설정** → 아래쪽 **내 앱** → 웹 아이콘 `</>` 클릭 → 앱 닉네임 입력 → 등록
   (Firebase 호스팅은 체크하지 않아도 돼요)
5. 화면에 나오는 `firebaseConfig = { ... }` 값을 복사해서 `config.js`의 같은 부분에 붙여넣기

> `apiKey`는 비밀번호가 아니라 "어느 프로젝트인지" 알려주는 주소 같은 값이라 GitHub에 올라가도 괜찮아요.

## 2단계. GitHub Pages에 올리기

1. https://github.com/new 에서 새 저장소 만들기 (예: `rani-manito`, **Public**)
2. **uploading an existing file** 링크 클릭 → 이 폴더의 파일들을 끌어다 놓기
   - `index.html`, `app.js`, `config.js`, `style.css`, `assets` 폴더
   - (원본 PNG, README, firestore.rules는 안 올려도 돼요)
3. **Commit changes**
4. 저장소의 **Settings → Pages** → Source: `Deploy from a branch` → Branch: `main` / `/ (root)` → Save
5. 1~2분 뒤 `https://<내아이디>.github.io/rani-manito/` 주소가 생겨요. 이 링크를 단톡방에 공유!

## 사용 방법

1. 각자 링크 접속 → **나도 참여하기** → 사진·닉네임·비밀번호 등록
2. 모두 등록되면 아무나 **🎁 마니또 뽑기** 버튼 클릭 (3명 이상)
3. 각자 **자기 사진**을 눌러 비밀번호 입력 → 선물 상자를 눌러 마니또 확인 🤫

## 참고

- 내 컴퓨터에서 미리 보려면: 이 폴더에서 `python3 -m http.server 8000` → http://localhost:8000
- 새 마니또 방을 처음부터 하고 싶으면 `config.js`의 `EVENT_ID`를 바꾸세요.
- 링크를 아는 사람은 누구나 참여/뽑기/다시 뽑기를 할 수 있어요. 친구들 단톡방에만 공유해 주세요.

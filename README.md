# 가족 안부 허브 — 자녀용 웹앱 MVP

형제 공동구독 "엄마가 먼저 묻는 가족방"의 자녀 쪽 화면. 부모님 쪽은 전화·ARS(vox.ai)만 쓴다.

## 화면
- `/` 랜딩 — 서비스 소개, 요금제 3종, 첫 달 무료 신청, FAQ (`/demo` 데모 링크)
- `/f/[자녀토큰]` 가족방 — 엄마 질문, AI 안부콜 주간 요약, 이번 주 물어볼 것 3가지, 누가 통화했나 + "통화했어요", 엄마 우체통(음성·글)
- `/f/[자녀토큰]/q/[질문ID]` 답장 페이지 (알림톡 "답장하기" 링크) — 빠른 답 버튼, 메모, 음성 녹음, "엄마께는 빼줘"
- `/f/[자녀토큰]/news` 월간 가족신문 미리보기 (인쇄용) · `/f/[자녀토큰]/settings` 연결 가능 시간·알림 설정
- `/admin` 운영자 홈 — KPI, 확인할 가족(연속 미응답·플래그), 가족 목록, 무료 신청자 관리
- `/admin/new` 가족 등록 — 부모님 정보·콜 시간, 형제 목록 → 자녀별 링크 발급
- `/admin/f/[가족ID]` 가족 운영 — 통화 기록(엄마 질문·기억 노트·회상 이야기 같이 입력), 질문 마감·요약, 주간 요약(통화 기록으로 초안), 녹음 동의, 알림톡 문구
- `/admin/f/[가족ID]/ars` ARS 대본 — 엄마가 전화하면 들을 1·2·3번 흐름 (0단계엔 운영자가 읽어드림)

## 실행
```
npm install
npm run dev
```
데모 링크: `/f/minsu-demo`, `/f/jiyoung-demo`, `/f/junho-demo`, `/admin`

## 배포 (Vercel)
1. Firebase 콘솔 `family-hub-anbu` → 프로젝트 설정 → 서비스 계정 → **새 비공개 키 생성** (JSON)
2. 음성 저장을 쓰려면 Blaze 요금제 연결 후 Storage 시작
3. Vercel → Add New Project → GitHub `benoblebright/family-hub` 가져오기
4. 환경변수: `FIREBASE_SERVICE_ACCOUNT`(JSON 한 줄 그대로), `ANTHROPIC_API_KEY`, `ADMIN_KEY`, `CRON_SECRET`, `VOX_*`
5. Deploy

## 환경변수 (.env.local)
- `ANTHROPIC_API_KEY` — 있으면 질문 분류·답장 요약을 Claude로, 없으면 규칙 템플릿으로 동작
- `CLAUDE_MODEL` — 기본 `claude-opus-5-5`
- `ADMIN_KEY` — 설정 시 `/admin/login`에서 로그인 필요
- `CRON_SECRET` — 예약 실행 주소(`/api/cron`)를 부를 때 쓰는 키. Vercel 환경변수와 GitHub 저장소 Secrets에 같은 값을 넣는다. 없으면 배포 환경에서는 예약 실행이 막힌다
- `VOX_API_KEY`, `VOX_FROM_NUMBER`, `VOX_WEBHOOK_SECRET`, `VOX_AGENT_ID` — vox.ai 연결(실제 문자 보내기·받기, AI 확인콜). 넣은 뒤 운영자 화면의 "연결 점검"(`/admin/vox`)에서 시험한다. 없으면 기록만 남고 문자·전화는 나가지 않는다
- `FIREBASE_SERVICE_ACCOUNT` — 있으면 Firestore·Cloud Storage에 저장, 없으면 `data/db.json`
- `FIREBASE_STORAGE_BUCKET` — 기본 `<프로젝트ID>.firebasestorage.app`

## 데이터
`data/db.json` + `data/audio/` (첫 실행 시 데모 가족 자동 생성, 지우면 초기화). 2단계에서 Supabase로 이전.

## 아직 없는 것
vox.ai 웹훅(통화 수신·요약 자동 적재), 솔라피 알림톡 발송, 음성 답장 STT, 결제.

# CloudBoard

Cloudflare Workers와 D1을 기반으로 새로 개발하는 한국형 게시판 엔진입니다. 그누보드식 게시판 그룹, 게시판별 권한 및 관리자 기능을 지향합니다. FreeIDX의 소스를 사용하지 않습니다.

## v0.1.0 개발판

- 한국어 반응형 사용자·관리자 UI (Hono 서버 렌더링)
- D1 마이그레이션, 게시판 그룹과 게시판 생성·수정·숨김
- 게시판별 목록·읽기·쓰기·댓글 등급, 분류, 페이지 크기, 기본 목록·카드형 스킨
- 회원가입, 로그인, 로그아웃, 관리자 보호, 회원 등급 및 차단, 세션 폐기
- 게시글·댓글 생성 및 삭제, 게시글 수정, 검색, 공지, 관리자 운영 기록
- PBKDF2-SHA256, 해시 세션 토큰, CSRF·Origin 검증, 입력 이스케이프, 요청 크기 및 빈도 제한

## 로컬 실행 (Node.js 24, pnpm 12)

```sh
pnpm install --frozen-lockfile
pnpm db:local
pnpm admin:init
pnpm dev --ip 127.0.0.1 --port 8787
```

관리자 계정은 로컬 초기화 명령으로 생성하며 `.cloudboard-local/initial-admin.json`에서 확인합니다. 비밀 파일은 Git에서 제외되며 생성된 비밀번호를 채팅·로그에 출력하지 않습니다. 기존 관리자 계정은 덮어쓰지 않습니다.

## 검증

```sh
pnpm typecheck
pnpm test
pnpm build
```

격리된 E2E 테스트 DB: `.wrangler/e2e`. 실제 로컬 D1과 Worker를 사용하며 기존 개발 DB 및 운영 DB를 사용하지 않습니다.

```sh
pnpm exec wrangler d1 migrations apply cloudboard-db --local --persist-to .wrangler/e2e
node scripts/init-admin.mjs --persist-to=.wrangler/e2e
pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8794 --persist-to .wrangler/e2e
# 별도 터미널에서 실행
pnpm test:e2e
```

재실행 시 서버를 종료하고 테스트 전용 `.wrangler/e2e`만 지웁니다.

## 운영 배포 주의

현재 개발판은 운영용 배포 준비가 완료되지 않았습니다. `wrangler.jsonc`의 D1 ID는 로컬 테스트용 자리표시자입니다. 원격 리소스 연결, 운영 관리자 생성, Turnstile, 이메일 검증, 세션 및 속도 제한 데이터 만료 정리, R2 비용 보호를 검증하기 전에는 배포하지 않습니다. R2, KV, 포인트, 파일 첨부, 테마 확장, 백업·이관은 후속 작업입니다. 자료실과 질문답변 스킨 선택은 현재 기본 목록으로 표시되는 예약 기능입니다.

기존 DCWX 운영 Worker와 원본 자료는 보존하며 유료 플랜 전환은 별도 승인 없이 수행하지 않습니다.

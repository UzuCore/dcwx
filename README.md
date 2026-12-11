# CloudBoard

Cloudflare Workers와 D1을 기반으로 새로 개발하는 한국형 게시판 엔진입니다. 그누보드식 게시판 그룹, 게시판별 권한 및 관리자 기능을 지향합니다. FreeIDX의 소스를 사용하지 않습니다.

## v0.4.0 개발판

### 포인트·댓글·게시글 운영

- 포인트 원장과 잔액의 원자적 반영, 회원가입 포인트, 게시판별 작성·댓글 지급/차감, 관리자 수동 조정 및 회원별 내역. 기본 비활성화이며 잔액 부족 시 해당 작성도 취소됩니다. 기존 글·회원에 소급 적용하지 않고 삭제·복원·수정으로 포인트를 재지급하지 않습니다.
- 한 단계 대댓글, 댓글 수정 및 이전/다음 커서 이동. 원댓글 삭제 후에도 이미 작성한 답글은 보존됩니다.
- 관리자 게시글 관리, 동일하거나 더 엄격한 공개·다운로드 조건을 갖춘 게시판으로 이동. 글 ID·댓글·첨부파일은 보존되며 대상 첨부 제한 및 진행 중 업로드도 검사합니다.
- 삭제 글은 7일 이내 관리자가 복원할 수 있습니다. 휴지통에 있는 첨부는 접근이 차단되고 보존 기간 동안 용량에 포함되며, 기간 종료 후 정리 작업에서 제한된 배치로 삭제합니다. 이전 버전에서 삭제된 글은 복원 대상이 아닙니다. 글·댓글 기록은 보존하고 자동 영구 삭제하지 않습니다.
- 포인트는 현금성 자산이 아니며 조회·다운로드 포인트, 복사, 알림·쪽지 등은 후속 작업입니다.

### 기존 v0.3.0 기능

### 그누보드형 게시판 및 회원 기능

- 게시판 설정 복제(데이터 제외, 복제본은 숨김), 비밀글 사용 안 함/선택/전용, 댓글 작성 및 추천·비추천·스크랩 기능 설정.
- 게시판별 첨부파일 업로드 등급, 개수와 파일 크기 제한. 전역 R2 비용 보호와 기존 다운로드 권한을 함께 적용합니다.
- 회원정보 및 자기소개 수정, 선택형 공개 프로필(기본 비공개, 닉네임·자기소개만 공개), 개인 스크랩 500개 제한과 접근 불가 항목 정리.
- 신규 가입 기본 등급 1~9 설정, 관리자 회원 검색(아이디·닉네임·이메일), 등급·상태 필터 및 커서 페이지 이동.
- 비밀글은 작성자와 관리자만 접근하며 제목도 타인 목록·검색에서 제외합니다. 공개 여부는 작성 시 결정하고 이후 변경할 수 없습니다. 비밀글 전용 설정은 신규 글에만 적용됩니다.
- 추천·비추천은 자기 글 제외, 회원당 글 하나에 한 번, 비밀글 제외. DB 유일키와 트리거로 동시 중복 요청 및 카운터 오류를 방지합니다.
- 그누보드5의 공개 기능을 참고해 CloudBoard에 독립적으로 구현했습니다. PHP 소스를 복사하거나 외부 의존성을 추가하지 않았습니다.

- 한국어 반응형 사용자·관리자 UI (Hono 서버 렌더링)
- D1 마이그레이션, 게시판 그룹과 게시판 생성·수정·숨김
- 게시판별 목록·읽기·쓰기·댓글 등급, 분류, 페이지 크기, 기본 목록·카드형 스킨
- 회원가입, 로그인, 로그아웃, 관리자 보호, 회원 등급 및 차단, 세션 폐기
- 게시글·댓글 생성 및 삭제, 게시글 수정, 검색, 공지, 관리자 운영 기록
- PBKDF2-SHA256, 해시 세션 토큰, CSRF·Origin 검증, 입력 이스케이프, 요청 크기 및 빈도 제한
- R2 스트리밍 첨부파일, 다운로드 권한, 원자적 용량 예약 및 요청량 제한, 실패 복구 및 자동 정리
- 비밀번호 변경 및 세션 폐기, 관리자 세션 12시간 제한, UTC 기준 요청량 관리
- 요청 단위 중복 조회 제거, 댓글 수 저장 및 인덱스 기반 이전/다음 페이지 이동

## 핵심 개발 지침

최적화, 속도 및 장기 운영 설계, 보안을 모든 배치의 필수 검증 기준으로 삼습니다. 상세 기준은 `AGENTS.md`를 따릅니다.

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
pnpm bench
pnpm bench:members
pnpm build
```

격리된 E2E 테스트 DB: `.wrangler/e2e`. 실제 로컬 D1과 Worker를 사용하며 기존 개발 DB 및 운영 DB를 사용하지 않습니다.

```sh
pnpm exec wrangler d1 migrations apply cloudboard-db --local --persist-to .wrangler/e2e
node scripts/init-admin.mjs --persist-to=.wrangler/e2e
pnpm exec wrangler d1 execute cloudboard-db --local --persist-to .wrangler/e2e --command 'UPDATE storage_quota SET max_bytes=30, warning_bytes=24 WHERE id=1'
pnpm exec wrangler d1 execute cloudboard-db --local --persist-to .wrangler/e2e --file tests/fixtures/pagination.sql
pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8794 --persist-to .wrangler/e2e
# 별도 터미널에서 실행
pnpm test:e2e
node scripts/pagination-e2e.mjs
```

재실행 시 서버를 종료하고 테스트 전용 `.wrangler/e2e`만 지웁니다.

## 개발 웹사이트와 운영 배포 주의

사용자 승인에 따라 기존 DCWX 주소 `https://dcwx.terabox-jiu.workers.dev`를 개발판 직접 확인용으로 사용합니다. 정식 공개 운영과는 구분합니다. 실제 접속 가능한 주소이므로 미공개 주소라는 이유로 접근 통제를 생략하지 않습니다. 개발판 검색엔진 수집 제한, 신규 가입 기본 중지, 관리자 인증을 유지합니다.

로컬 개발 설정 `wrangler.jsonc`와 원격 개발 사이트 설정 `wrangler.preview.jsonc`를 분리합니다. 원격 설정 및 초기 관리자 정보 `.cloudboard-local/preview/initial-admin.json`은 Git에서 제외합니다. 원격 관리자 초기화는 최초에만 `node scripts/init-admin.mjs --remote-preview`로 실행하며 기존 계정을 덮어쓰지 않습니다. 후속 배치는 현재 원격 상태를 확인하고 검증한 뒤 `pnpm exec wrangler deploy --config wrangler.preview.jsonc --keep-vars`로 배포합니다. 원격 DB 마이그레이션은 변경 내용을 먼저 검토하며 기존 DB를 보존합니다.

Turnstile, 이메일 검증, 원격 성능·보안 및 실제 브라우저 QA는 정식 공개 운영 전 완료해야 합니다. KV, 테마 확장, 백업·이관은 후속 작업입니다. 자료실과 질문답변 스킨 선택은 현재 기본 목록으로 표시되는 예약 기능입니다.

### R2 비용 보호

- Standard 전용, CloudBoard가 예약·관리하는 객체 합계 9,000,000,000 bytes 상한 / 8,000,000,000 bytes 경고. 20MB/파일, 게시글당 10개.
- Class A 예약: 하루 5,000건 / 월 800,000건. Class B: 하루 20,000건 / 월 8,000,000건. 두 제한 중 먼저 도달한 한도가 적용됩니다. UTC 기준이며 실패한 요청도 보수적으로 예약량을 사용합니다.
- 객체를 저장하기 전에 D1 트리거로 용량을 원자적으로 예약하고, 삭제가 성공한 후에만 해제합니다. 30분 주기 정리에서 하루 이상 미완료된 파일과 삭제 대기 파일을 제한된 배치로 정리합니다.
- 이 지표는 CloudBoard 전용 버킷에 대한 앱 내부 예약량입니다. 계정의 실제 청구 사용량과 같지 않으며 다른 버킷·외부 API·직접 저장 작업·D1 한도는 통제하지 못합니다. 따라서 0원 운영을 보장하지 않습니다. 운영 시작 전 전용 비공개 버킷과 외부 쓰기 차단, 계정 비용 경고 및 대사 절차를 확인해야 합니다.
- Cloudflare 공식 참고: https://developers.cloudflare.com/r2/pricing/ 및 https://developers.cloudflare.com/d1/platform/limits/

기존 DCWX 운영 Worker와 원본 자료는 보존하며 유료 플랜 전환은 별도 승인 없이 수행하지 않습니다.

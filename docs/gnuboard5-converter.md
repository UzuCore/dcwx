# 그누보드5 전용 오프라인 컨버터 (1차)

## 범위

CloudBoard 개발 작업트리에서 실행하는 전용 CLI입니다. 그누보드5의 MySQL/MariaDB SQL 덤프를 직접 **읽어** 기존 CloudBoard 이관 도구의 JSON 형식으로 바꿉니다. SQL 실행, MySQL 접속, 사이트 변경, 자동 회원 생성 또는 클라우드 업로드는 하지 않습니다. 그누보드 원본에서 내보낼 권한을 확보한 자료만 사용하세요.

공식 구조 참고: https://github.com/gnuboard/gnuboard5/blob/master/install/gnuboard5.sql 및 https://github.com/gnuboard/gnuboard5/blob/master/bbs/write_comment_update.php . 실제 설치 버전, 커스텀 스킨/플러그인, 데이터 일관성은 별도 확인해야 합니다.

### 1. 원본 덤프 준비

- 단일 그누보드5 DB의 일관된 UTF-8 SQL 덤프. 가능한 경우 원본의 쓰기 활동을 중지하고 일관된 백업을 확보하세요. MyISAM은 단순 single-transaction만으로 일관성을 보장하지 않습니다.
- 필요한 테이블: 접두사 + board, group, board_file, 선택 게시판별 write_<게시판 ID>. 예: g5_board, g5_group, g5_board_file, g5_write_free. 첨부 메타데이터 테이블은 비어 있더라도 CREATE TABLE 정의를 포함해야 합니다. 원본 g5_member는 불필요합니다. DB 암호/개인정보가 있는 다른 테이블은 가능한 한 내보내지 마세요.
- 통상적인 mysqldump의 CREATE TABLE 및 INSERT INTO ... VALUES(단일/확장 INSERT, 컬럼명 명시 또는 CREATE 정의 순서)를 지원합니다. --complete-insert, --default-character-set=utf8mb4, --skip-triggers, --skip-routines, --skip-events 옵션을 권장합니다. 데이터베이스 이름 지정 CREATE DATABASE/USE, 함수·저장 프로시저, REPLACE/UPDATE 등 변경문, 비표준 SQL 모드, 필요한 컬럼의 바이너리 리터럴은 거부합니다. 여러 DB가 섞인 덤프를 지원하지 않습니다. 일반적인 백업의 관리용 SET/LOCK/키 활성·비활성 구문은 읽고 넘깁니다. SQL 문은 실행하지 않습니다.
- 로컬에서 승인받은 전용 폴더를 사용하세요. 덤프/설정/변환 JSON/SQLite에 계정 식별자와 게시물 내용이 포함될 수 있습니다. Git에 넣거나 공개 공유하지 마세요. Windows에서는 폴더 ACL을 제한하세요.
- 현재 한도: 입력 SQL 64MiB, 선택 테이블에서 보유하는 행 총 100,000개, 게시판 선택 1~20개. 출력 게시글 5,000개, 댓글 15,000개, 작성자 5,000명 및 각 출력 JSON 16MiB. 큰 DB는 원본에서 게시판 단위로 나누어 일관되게 백업해야 합니다. 한 게시판 자체가 한도를 초과하면 이번 컨버터로 전량 이전할 수 없습니다.

### 2. 게시판 목록 확인

```powershell
cd D:/DCWX/engine
pnpm convert:gnuboard5 --dump=D:/private-import/gnuboard.sql --prefix=g5_
```

게시판 ID, 그룹 ID, 원본 기록상의 글/댓글 수, 기본 공개 후보 여부를 JSON으로 표시합니다. 다른 접두사를 사용하면 정확한 값을 지정하세요. 이 단계는 개별 글/첨부를 검증하는 것이 아닙니다.

### 3. 이전할 게시판 지정

`conversion.json`:

```json
{
  "format": "cloudboard-gnuboard5-v1",
  "source": "g5-old-site",
  "prefix": "g5_",
  "timezone_offset_minutes": 540,
  "boards": [
    {"table": "free", "slug": "archive-free"},
    {"table": "notice", "slug": "archive-notice"}
  ]
}
```

시간대 오프셋 540은 한국 표준시(UTC+9) 원본의 예시입니다. 원본 시간대를 확인해야 하며 고정 오프셋만 지원합니다. DST가 포함된 서버 자료는 별도로 날짜를 검증해야 합니다. source는 이전 배치를 식별하는 고유 이름입니다. 대상 게시판 slug는 기존 CloudBoard와 충돌하지 않아야 합니다. 현재는 원본 그룹 구조 전체를 보존하는 대신 기존 이관 도구의 검토 그룹에 배치합니다.

### 4. 변환 미리보기

```powershell
pnpm convert:gnuboard5 --dump=D:/private-import/gnuboard.sql --config=D:/private-import/conversion.json
```

기본은 파일을 만들지 않는 미리보기입니다. 선택한 게시판 메타데이터의 글/댓글 개수와 실제 덤프를 대조합니다. 누락 테이블/컬럼, 중복 원본 ID, 고아 댓글/첨부, 잘못된 공지 ID, 지원하지 않는 SQL은 전체 분석 실패로 처리합니다. 덤프의 작성 당시 권한 및 플러그인별 공개 조건은 이 도구만으로 입증할 수 없습니다.

게시글과 모든 댓글이 지원되는 일반 공개 텍스트에 해당할 때만 포함합니다. 제한 그룹/게시판, 인증/기기 제한, 읽기 포인트가 0이 아닌 게시판, 비밀글/댓글, HTML 옵션, 첨부, 공지, 비회원 작성자, 링크 필드/사용 중인 커스텀 여분필드, 계층형 게시글 답변 및 2단계 이상의 댓글 답글은 보류합니다. 한 댓글이 보류되면 전체 원글과 그 댓글을 보류합니다. 글의 댓글 수 불일치나 잘못된 댓글 관계도 해당 글 전체를 보류합니다. 분류는 글 단위 최초 원인 1개이며 모든 문제의 완전한 목록은 아닙니다.

결과의 included/held, reasons, held_records(게시판 ID, 글 ID, 댓글 수, 사유)를 확인하세요. 보류 목록에 원문이나 비밀글 내용은 포함하지 않습니다. 덤프의 UTF-8 디코딩 텍스트 SHA-256을 기록합니다. 원본 파일의 바이트 해시(예: BOM 포함 여부)와 반드시 같지는 않습니다. complete는 선택한 공개 텍스트 배치에서 보류 자료가 없다는 뜻이지 전체 그누보드 데이터의 완전 이전을 보장하지 않습니다.

### 5. 변환 파일 생성

```powershell
pnpm convert:gnuboard5 --dump=D:/private-import/gnuboard.sql --config=D:/private-import/conversion.json --output=D:/private-import/converted --confirm=reviewed-public
```

지원하지 않는 자료가 있으면 위 명령은 출력하지 않습니다. 원본 권한과 보류 목록을 충분히 확인하고 지원되는 공개 부분만 별도로 이전하기로 결정했다면 명시적으로 --confirm=reviewed-public-subset을 사용하세요. 기존 폴더를 덮어쓰지 않습니다.

생성 파일:
- legacy.json: 기존 CloudBoard 이관 형식. 게시글 제목·본문·날짜·작성자 식별자, 댓글 및 1단계 답글 관계, 게시판별 원본 ID.
- author-map.json: 실제 사용된 그누보드 회원 ID 목록과 비어 있는 user_id(null). 사용자가 확인한 현재 CloudBoard 활성 일반 회원 ID를 직접 입력해야 합니다. 이메일 일치 자동 연결, 비밀번호/해시 이관, 새 계정 생성은 하지 않습니다.
- report.json: 건수, 보류 사유와 원본 식별자, 변환 조건.

그누보드 wr_datetime은 원래 생성 시각으로 처리합니다. wr_last는 최근 활동 시각이므로 수정 시각으로 사용하지 않습니다. CloudBoard updated_at은 생성 시각으로 설정합니다. 조회수/추천수/카테고리/원래 그룹/스킨/회원 포인트 등은 아직 보존되지 않습니다. HTML 원문을 일반 텍스트로 강제 전환하지 않으며 파일 데이터는 읽거나 이동하지 않습니다.

### 6. CloudBoard 이관 검토본 생성

author-map.json의 null 값을 실제로 확인한 대상 회원 번호로 채운 뒤, **현재 개발 마이그레이션이 적용된 신뢰할 수 있는 로컬 Wrangler SQL 백업**으로 아래 명령을 실행합니다. 입력 원본과 변환 결과를 먼저 검토하세요.

```powershell
pnpm import:legacy --snapshot=D:/private-import/current.sql --input=D:/private-import/converted/legacy.json --mapping=D:/private-import/converted/author-map.json --actor=1
```

검토본 파일을 별도로 생성하려면 --output=D:/private-import/review.sqlite --confirm=stage-only 를 추가합니다. 기존 회원·게시물·설정은 보존되며 이관된 게시판은 제한 그룹/비활성/10등급 상태입니다. 원격 D1에 직접 쓰거나 게시판을 공개하지 않습니다. 상세 조건은 [기존 이관 도구](legacy-import.md)를 참고하세요.

### 검증 및 남은 범위

`node --experimental-strip-types --test tests/gnuboard5-converter.test.mjs` 및 `node scripts/bench-gnuboard5-converter.mjs`. 합성 G5 SQL 덤프와 실제 Wrangler 로컬 SQL 백업을 연결한 검증을 수행합니다. 실제 그누보드 사이트 백업은 아직 제공되지 않았습니다. HTML, 첨부/R2, 신규 회원 이전 및 재인증, 포인트, 제한 글, 모든 정책/메타데이터, 대형 배치 분할 및 원격 적용은 후속 개발·검증이 필요합니다.

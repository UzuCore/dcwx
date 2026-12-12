# 그누보드5 전용 오프라인 컨버터 (14차)

## 범위

CloudBoard 개발 작업트리에서 실행하는 전용 CLI입니다. 그누보드5의 MySQL/MariaDB SQL 덤프를 직접 **읽어** 기존 CloudBoard 이관 도구의 JSON 형식으로 바꿉니다. SQL 실행, MySQL 접속, 사이트 변경, 자동 회원 생성 또는 클라우드 업로드는 하지 않습니다. 그누보드 원본에서 내보낼 권한을 확보한 자료만 사용하세요.

공식 구조 참고: https://github.com/gnuboard/gnuboard5/blob/master/install/gnuboard5.sql , https://github.com/gnuboard/gnuboard5/blob/master/bbs/write_comment_update.php 및 HTML 표시 규칙 https://github.com/gnuboard/gnuboard5/blob/master/lib/common.lib.php . 실제 설치 버전, 커스텀 스킨/플러그인, 데이터 일관성은 별도 확인해야 합니다.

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
    {"table": "free", "slug": "patch", "name": "게임패치"},
    {"table": "notice", "slug": "archive-notice"}
  ]
}
```

시간대 오프셋 540은 한국 표준시(UTC+9) 원본의 예시입니다. 원본 시간대를 확인해야 하며 고정 오프셋만 지원합니다. DST가 포함된 서버 자료는 별도로 날짜를 검증해야 합니다. source는 이전 배치를 식별하는 고유 이름입니다. 대상 게시판 slug는 기존 CloudBoard와 충돌하지 않아야 합니다. 선택 항목의 name은 생략 가능하며 지정하면 대상 표시 이름만 변경됩니다. 원본 table 및 이관 대응표의 원본 ID는 그대로 유지합니다. 선택 목록에 없는 게시판과 글은 변환하지 않습니다. 현재는 원본 그룹 구조 전체를 보존하는 대신 기존 이관 도구의 검토 그룹에 배치합니다.

### 4. 변환 미리보기

```powershell
pnpm convert:gnuboard5 --dump=D:/private-import/gnuboard.sql --config=D:/private-import/conversion.json
```

기본은 파일을 만들지 않는 미리보기입니다. 선택한 게시판 메타데이터의 글/댓글 개수와 실제 덤프를 대조합니다. 누락 테이블/컬럼, 중복 원본 ID, 고아 댓글/첨부, 잘못된 공지 ID, 지원하지 않는 SQL은 전체 분석 실패로 처리합니다. 덤프의 작성 당시 권한 및 플러그인별 공개 조건은 이 도구만으로 입증할 수 없습니다.

기본은 일반 공개 텍스트만 포함합니다. 제한 그룹/게시판, 인증/기기 제한, 읽기 포인트가 0이 아닌 게시판, 비밀글/댓글, 기본 모드의 HTML 옵션, 실제 첨부, 공지, 비회원 작성자, 링크 필드/사용 중인 커스텀 여분필드, 계층형 게시글 답변 및 2단계 이상의 댓글 답글은 보류합니다. 파일 테이블 정의와 메타데이터가 모두 존재하는 완전한 빈 첨부 슬롯만 무시합니다. 인라인 이미지 자리표시자도 보류합니다. 한 댓글이 보류되면 전체 원글과 그 댓글을 보류합니다. 글의 댓글 수 불일치나 잘못된 댓글 관계도 해당 글 전체를 보류합니다. 분류는 글 단위 최초 원인 1개이며 모든 문제의 완전한 목록은 아닙니다.

**선택 사항 — HTML 서식**: conversion.json의 최상위에 `"html_mode": "safe"`를 추가하면 HTML1 및 단순 HTML2의 공개 게시글을 안전한 서식으로 변환합니다. 기존 렌더러의 허용 태그/속성 검사와 정규화를 사용하며 굵게/기울임, 문단, 줄바꿈, 목록, 표, 인용, 코드, HTTP(S) 절대 링크를 지원합니다. 단순 HTML2는 줄바꿈을 br로 바꿉니다. HTML2의 태그 내부 줄바꿈, 표/코드/사전 서식 내부 줄바꿈은 보류합니다. 상대 주소, 앵커, 이미지·동영상·임베드, 스크립트, 인라인 스타일/클래스 등 지원하지 않는 구조·속성, 비밀글, HTML 댓글은 강제 삭제/텍스트 변환하지 않고 해당 글 스레드를 보류합니다. 원문 HTML 최대 50,000자와 정규화 결과 텍스트 최대 20,000자, DOM 4,000 노드/깊이 48 한도. 출력에는 HTML과 검색용 일반 텍스트를 함께 보존하며 이관 도구에서도 둘의 일치 여부를 다시 확인합니다. 원래 사이트와 픽셀 단위 동일한 서식이나 모든 HTMLPurifier 동작을 보장하지 않습니다.

결과의 included/held, reasons, held_records(게시판 ID, 글 ID, 댓글 수, 사유)를 확인하세요. 보류 목록에 원문이나 비밀글 내용은 포함하지 않습니다. 덤프의 UTF-8 디코딩 텍스트 SHA-256을 기록합니다. 원본 파일의 바이트 해시(예: BOM 포함 여부)와 반드시 같지는 않습니다. complete는 선택한 공개 텍스트 배치에서 보류 자료가 없다는 뜻이지 전체 그누보드 데이터의 완전 이전을 보장하지 않습니다.

**선택 사항 — 공지 상태**: 최상위에 `"notice_mode": "preserve"`를 추가하면 나머지 조건을 모두 통과한 공개 공지글의 고정 상태를 보존합니다. 실제 공지 목록에 포함된 원본 ID만 고정되며 새 `cloudboard-public-notices-v1` 형식에 일반 텍스트와 안전한 HTML을 함께 담을 수 있습니다. 기존 두 형식의 고정글 거부 규칙은 유지합니다. 원본 공지 순서까지 보존하는 것은 아니며, 잘못된 공지 ID는 계속 전체 변환을 거부합니다. 비밀글, 제한 게시판, 첨부 포함 글 및 미지원 HTML은 여전히 보류합니다.

### 5. 변환 파일 생성

```powershell
pnpm convert:gnuboard5 --dump=D:/private-import/gnuboard.sql --config=D:/private-import/conversion.json --output=D:/private-import/converted --confirm=reviewed-public
```

지원하지 않는 자료가 있으면 위 명령은 출력하지 않습니다. 원본 권한과 보류 목록을 충분히 확인하고 지원되는 공개 부분만 별도로 이전하기로 결정했다면 명시적으로 --confirm=reviewed-public-subset을 사용하세요. 기존 폴더를 덮어쓰지 않습니다.

생성 파일:
- legacy.json: 기존 CloudBoard 이관 형식. 게시글 제목·본문·날짜·작성자 식별자, 댓글 및 1단계 답글 관계, 게시판별 원본 ID. HTML 글이 있으면 cloudboard-public-rich-v1 형식 및 정규화 body_html을 사용하며 기존 일반 텍스트 형식은 그대로 호환됩니다.
- author-map.json: 실제 사용된 그누보드 회원 ID 목록과 비어 있는 user_id(null). 사용자가 확인한 현재 CloudBoard 활성 일반 회원 ID를 직접 입력해야 합니다. 이메일 일치 자동 연결, 비밀번호/해시 이관, 새 계정 생성은 하지 않습니다.
- report.json: 건수, 보류 사유와 원본 식별자, 변환 조건.

그누보드 wr_datetime은 원래 생성 시각으로 처리합니다. wr_last는 최근 활동 시각이므로 수정 시각으로 사용하지 않습니다. CloudBoard updated_at은 생성 시각으로 설정합니다. 조회수/추천수/카테고리/원래 그룹/스킨/회원 포인트 등은 아직 보존되지 않습니다. 지원하지 않는 HTML을 일반 텍스트로 강제 전환하지 않으며 이 변환 명령 자체는 파일 데이터를 읽거나 이동하지 않습니다.

### 6. CloudBoard 이관 검토본 생성

author-map.json의 null 값을 실제로 확인한 대상 회원 번호로 채운 뒤, **현재 개발 마이그레이션이 적용된 신뢰할 수 있는 로컬 Wrangler SQL 백업**으로 아래 명령을 실행합니다. 입력 원본과 변환 결과를 먼저 검토하세요.

```powershell
pnpm import:legacy --snapshot=D:/private-import/current.sql --input=D:/private-import/converted/legacy.json --mapping=D:/private-import/converted/author-map.json --actor=1
```

검토본 파일을 별도로 생성하려면 --output=D:/private-import/review.sqlite --confirm=stage-only 를 추가합니다. 기존 회원·게시물·설정은 보존되며 이관된 게시판은 제한 그룹/비활성/10등급 상태입니다. 원격 D1에 직접 쓰거나 게시판을 공개하지 않습니다. 상세 조건은 [기존 이관 도구](legacy-import.md)를 참고하세요.

### 7. 첨부파일 이관 전 검사 (별도 CLI)

첨부가 있는 게시글은 아직 본문 이관 대상에서 보류됩니다. 그누보드 데이터 폴더의 백업을 확보한 뒤 별도 검사 명령을 사용할 수 있습니다.

```powershell
pnpm inventory:gnuboard5 --dump=D:/private-import/gnuboard.sql --config=D:/private-import/conversion.json
pnpm inventory:gnuboard5 --dump=D:/private-import/gnuboard.sql --config=D:/private-import/conversion.json --files-root=D:/private-import/data/file --output=D:/private-import/attachments.json
```

첫 번째는 SQL 메타데이터만 검사합니다. 두 번째는 그누보드 data/file 폴더의 승인된 로컬 복사본을 대상으로 크기와 SHA-256을 검증합니다. 이 경로 바로 아래에 게시판별 폴더가 있어야 합니다. 원본 DB와 파일은 같은 시점의 변경되지 않는 백업이어야 합니다. 사용자가 확인한 로컬 절대 경로 및 새 JSON 출력 파일만 사용하세요. 검사 중 다른 프로세스가 파일/경로를 변경하지 않아야 합니다. Windows ACL을 제한하고 보고서는 비공개로 보관하세요.

첨부 테이블의 CREATE TABLE 정의와 bf_no, bf_source, bf_file, bf_filesize가 필요합니다. 신형 bf_fileurl/bf_thumburl/bf_storage가 스키마에 있으면 해당 필드도 빠짐없이 내보내야 합니다. 빈 슬롯, 중복 번호, 고아 파일, wr_file 개수 불일치, 공개/다운로드 제한 및 비밀 스레드, 외부 저장소 참조, 중복 저장 경로를 확인합니다. 제한 스레드·외부 저장소 파일의 경로/원래 이름/내용은 보고서에 내보내지 않고 파일을 열지 않습니다.

로컬 파일은 안전한 단일 경로 이름과 실제 경로·일반 파일·링크 수를 확인하고, 크기가 정확하면 64KiB 고정 버퍼로 SHA-256을 계산합니다. 심볼릭 링크/디렉터리 접합점/하드링크를 거부합니다. 검사 전후 파일 상태를 비교하지만 악성 동시 경로 변경을 완전히 방지하는 파일 샌드박스는 아닙니다. 파일당 20,000,000 bytes, 게시글당 10개, 선택 파일 슬롯 20,000개, 해시 읽기 예산 512MiB입니다. 초과 자료는 보류하거나 입력 한도를 초과하면 거부합니다.

`metadata_only`는 파일 미검사, `verified_local`은 크기와 해시 확인 완료입니다. 이 상태는 바이러스 검사, MIME 검증, 실제 공개 적합성 또는 R2 업로드 성공을 뜻하지 않습니다. complete는 검사한 선택 파일 목록의 로컬 검증 여부이며 전체 데이터 이관 완료가 아닙니다. 이 단계는 파일 복사·첨부 DB 행 생성·실제 업로드·권한 변경을 하지 않습니다. R2 연결, 인라인 이미지 재작성, 업로드 예약/용량 한도와 장애 복구는 후속 개발 및 검증 범위입니다.

### 8. 회원 이전 준비 및 작성자 검토 (오프라인)

회원 인증이나 계정 발급과 분리된 검토 명령입니다. 비밀번호 해시/이메일/전화/IP 등을 제외한 최소한의 승인된 원본 회원 목록과 선택 게시판 작성자별 글/댓글 건수만 사용합니다. 입력 JSON은 정확히 다음 형식이며 추가 회원 필드는 거부합니다.

```json
{
  "format": "cloudboard-gnuboard5-roster-v1",
  "source": "g5-old-site",
  "timezone_offset_minutes": 540,
  "members": [{
    "mb_no": 1, "mb_id": "old_member", "mb_nick": "Example",
    "mb_level": 2, "mb_point": 0,
    "mb_datetime": "2024-01-02 09:00:00",
    "mb_leave_date": "", "mb_intercept_date": "",
    "mb_email_certify": ""
  }],
  "authorship": [{"source_id":"old_member","posts":1,"comments":0}]
}
```

```powershell
pnpm review:gnuboard5-members --input=D:/private-import/member-roster.json
pnpm review:gnuboard5-members --input=D:/private-import/member-roster.json --output=D:/private-import/member-review.json
```

최대 입력 8MiB/회원 5,000명/글 5,000개/댓글 15,000개. 원본 ID/번호 중복, 작성자 누락, 대상 아이디 형식 및 대소문자 충돌, 탈퇴/차단, 관리자(10등급 및 admin/root), 닉네임·가입일·포인트·등급 범위를 검사합니다. 원본 등급·잔여 포인트·가입일·과거 이메일 인증 기록 및 작성 건수는 검토 자료에 보존합니다. 기존 계정 자동 연결이나 회원 생성, 권한/포인트 지급, 인증 상태 승계, 비밀번호 이전 또는 실제 이메일 발송은 하지 않습니다. 모든 대상 계정 번호/등급/포인트는 null, 인증 여부는 false입니다. 원본 관리자가 작성한 글의 소유권은 별도 검증이 필요하며 기존 공개 이관 도구의 활성 일반 회원 매핑 제한은 유지합니다. 모든 회원을 포함한 검토표와 전체 작성자 매핑표는 실제 변환에 포함된 작성자 전용 매핑 파일과 구별하여 사용하세요. 파일은 비공개로 관리하며 기존 출력을 덮어쓰지 않습니다.

### 9. 기존 대용량 첨부의 비공개 관리자 이관 패키지

일반 사용자 업로드의 파일당 20,000,000 bytes 제한 및 DB 제약을 변경하지 않습니다. 기존 관리자 특별 등록 자료를 포함한 원본 첨부만 별도의 로컬 검토 패키지로 보존합니다. 아래 도구는 Linux/WSL Python 3 표준 라이브러리로 동작하며 Cloudflare 접속, R2 업로드, D1 쓰기, 권한 변경 기능이 없습니다. --confirm은 로컬 작업의 명시적 확인이지 관리자 인증 수단이 아닙니다.

입력은 승인된 원본 검토 SQLite(dcwx-source-review-v1)입니다. 이 형식에는 source_boards, source_groups, source_writes, source_attachments, review_info가 있고 원본 파일의 경로/크기/검증 SHA-256을 보관합니다. 변경되지 않는 별도 검토본을 사용하며 실행 사용자가 소유한 0600 파일/0700 디렉터리가 필요합니다. 임의 MySQL SQL이나 운영 DB를 이 명령으로 열지 않습니다. 대상 slug와 원본 게시판 선택 범위는 검토본의 전체 선택 목록과 정확히 일치해야 합니다.

아래 예시에서는 실제 검토본의 디렉터리를 지정합니다. source-review.sqlite와 원본 첨부 파일은 변경하지 않습니다.

```bash
python3 -B scripts/gnuboard5-package.py \
  --snapshot=/private/review/source-review.sqlite \
  --scope=free:patch,membership:membership,photo:photo
```

위 명령은 계획과 집계만 출력합니다. 패키지를 생성하려면 아래처럼 원본 data/file 경로, 새 비공개 출력 디렉터리 및 확인 옵션을 추가합니다.

```bash
python3 -B scripts/gnuboard5-package.py \
  --snapshot=/private/review/source-review.sqlite \
  --scope=free:patch,membership:membership,photo:photo \
  --files-root=/private/gnuboard/data/file \
  --output=/private/review/attachments-package \
  --confirm=private-admin-archive
```

- 패키지에는 manifest.json, objects/<sha256>.blob, complete.json이 들어갑니다. 원본 게시판/글/슬롯, 목표 slug, 원본 파일명, 크기, 해시 및 원본 읽기·다운로드·그룹 접근 정책을 기록합니다. 비밀 댓글 등 특수 접근이 필요한 스레드는 별도로 표시합니다. 모든 파일은 비공개 관리자 검토 보류 상태이며 실제 대상 글/첨부 ID는 null입니다.
- 파일당 최대 256MiB, 전체 논리 용량 3GiB, 첨부 슬롯 20,000개, 1MiB 스트리밍 버퍼. 이 한도는 로컬 이관 작업의 자원 상한이지 사이트 업로드 한도가 아닙니다. 원본 경로/심볼릭 링크/하드링크, 파일 개수, 크기, SHA-256, 원본 변경 여부를 검사하고 복사본도 다시 해시 검증합니다. 내용이 같은 파일은 패키지 내부에서만 해시 기반 중복 제거하며 원본 참조는 유지합니다.
- 완전히 비어 있는 슬롯으로 설명되는 원본 wr_file 개수 차이만 별도로 기록하고 허용합니다. 실제 첨부 누락, 설명되지 않는 개수 차이, 외부 저장소 참조, 불완전한 검토본은 거부합니다. 단순 개수 보정을 원본 DB에 적용하지 않습니다.
- 파일 생성 시 기존 경로를 덮어쓰지 않으며 독점 잠금 및 임시 파일의 검증/동기화 후 게시를 사용합니다. 중간 실패 시 완료 표식이 없으며 정상 복사된 객체만 남습니다. 원인을 확인하고 동일한 인수에 --resume을 추가하면 이미 복사된 객체와 원본 참조를 재검증한 뒤 이어서 처리합니다. 강제 종료로 남은 임시 파일이나 알 수 없는 항목은 자동 삭제하지 않고 수동 검토를 요구합니다. 완료된 패키지의 --resume은 다시 검증만 합니다.
- 별도 --verify는 원본 파일 경로 없이 검토 SQLite와 --scope, --output, --verify만 지정합니다. 검토본 해시 및 매니페스트, 완료 표식, 파일 개수와 모든 객체의 해시를 검사합니다. 파일과 폴더의 로컬 접근 권한을 확인하지만 암호화, 악성코드 검사, 악의적인 동일 사용자/관리자의 변경을 차단하는 샌드박스는 아닙니다.
- 일반 첨부의 DB 20MB 제약은 그대로이므로 이 패키지를 일반 업로드 요청으로 전송하면 안 됩니다. 아래의 별도 로컬 이관 적용 도구를 사용합니다. 9GB 앱 저장 한도에서 계산한 여유량과 예상 최소 저장 요청 수는 다른 자료 사용량·재시도·계정 전체 과금을 반영하지 않는 참고 수치입니다.

### 10. 관리자 전용 기존 첨부 로컬 적용

`0031_legacy_attachment_intake.sql`은 기존 일반 첨부 테이블을 변경하지 않는 별도 비공개 예약 테이블을 추가합니다. 일반 20MB 제한과 기존 업로드/다운로드 정책을 유지하며, 예약 파일도 기존 storage_quota.used_bytes에 합산합니다. 운영 DB나 R2를 직접 적용하는 명령은 아직 제공하지 않습니다.

입력은 현재 스키마의 신뢰할 수 있는 CloudBoard 이관 검토 SQLite(앞선 import:legacy에서 생성), 별도 비공개 첨부 패키지, 검토된 원본 batch digest 및 패키지 manifest SHA-256, 활성 관리자 ID입니다. 대상 게시글 ID는 운영자 입력이나 파일명에서 임의로 추정하지 않고 원본 이관 대응표에서 정확히 찾아야 합니다. --actor는 검토 DB 내부의 승인 관리자 식별자로, 운영 HTTP 인증을 대체하지 않습니다. 원본/대상 파일은 변경하지 않는 로컬 정적 검토본을 사용하고, Windows에서는 출력 상위 폴더의 ACL을 운영자가 별도로 제한해야 합니다. Linux에서는 소유자 0600 파일 및 0700 폴더를 검사합니다.

```powershell
pnpm intake:legacy-attachments --snapshot=D:/private-review/review.sqlite --package=D:/private-review/attachments-package --source=g5-old-site --manifest-sha=REVIEWED_MANIFEST_SHA256 --batch-sha=REVIEWED_BATCH_SHA256 --actor=1
```

기본은 검토만 수행하며 입력/대상 DB를 변경하지 않습니다. 두 SHA-256 값은 실제 검토한 64자리 소문자 16진수로 바꿉니다. 모든 파일의 패키지 해시와 완료 표식, 원본/대상 게시판·글 대응 및 정책을 검사합니다. 이번 버전은 최대 100개 파일, 개별 256MiB, 합계 3GiB의 **전체 배치**만 허용하며 한 개라도 대상 누락·제한 정책·비밀 스레드·댓글 첨부가 있으면 적용하지 않습니다. 실제 데이터의 보류 항목은 먼저 기존 이관 변환 및 권한 매핑에서 해결해야 합니다.

모든 파일이 가능하면 같은 인수에 `--output=D:/private-review/intake-stage --confirm=stage-private`를 추가합니다. 새 디렉터리에서만 작업하며 기존 입력 SQLite를 복제한 review.sqlite와 별도 objects 로컬 미러를 만듭니다. DB 트랜잭션에서 용량을 원자적으로 예약하고, SHA-256 기반 전용 legacy/ 객체 키를 생성합니다. 일반 업로드는 이 경로에 접근하지 않습니다. 파일 복사 및 재해시가 성공한 경우에만 상태를 reserved에서 verified로 변경합니다. 동일 배치 및 객체는 중복 차감하지 않으며 파일당 1MiB 스트리밍 버퍼를 사용합니다.

중단 이후 원본 검토본과 동일한 인수에 `--resume=yes`를 추가하면 기존 예약과 파일을 재검증하고 복구합니다. 기존 파일을 다른 내용으로 덮어쓰지 않습니다. 강제 종료 후 알 수 없는 파일이나 잠금이 남아 있다면 수동 검토해야 합니다. `--cancel=yes`는 별도의 명시적 취소로, 이 로컬 미러의 정확한 키만 삭제한 뒤 예약 용량을 반환합니다. 실패 시 예약은 유지됩니다. 완료 표식은 재검증/취소가 시작되면 철회하며, 전체 검증 이후에만 다시 생성합니다. 저장 객체를 직접 수정/삭제하지 마세요.

예약/검증/취소 감사 기록과 원본 대응표, 게시판 비활성·등급10·업로드0 및 비공개 그룹을 유지합니다. 이관 예약이 있는 글의 이동·삭제·비밀 상태 변경, 검토 게시판 공개 또는 검토 그룹 회원 부여는 명시적으로 차단됩니다. 정상 기존 게시판은 영향을 받지 않습니다. 백업 검증기는 일반 첨부와 이관 첨부 예약 합계 및 비공개 대응 관계를 함께 검사합니다. 파일 미러에 대한 검증은 별도의 로컬 명령에서 수행합니다.

실제 R2/D1 게시·다운로드, 비밀/제한 자료 보존 및 공개 승인, 실 운영 요청 예산·예약·GC·원격 장애 복구는 후속 구현 범위입니다. verified는 로컬 파일이 정확하다는 뜻이지 R2 업로드나 공개 허가를 뜻하지 않습니다. 현재 이관 테이블의 파일은 사이트에서 조회하거나 다운로드할 수 없습니다. 운영 DB를 이 검토 SQLite로 덮어쓰지 마세요.

### 11. 전체 원본 본문/댓글 검토 및 에디터 이미지 패키지

앞선 공개 글 전용 변환과 달리, 이 검토 도구는 제한/비밀 자료와 첨부 및 깊은 댓글 답글을 포함한 선택 게시판 전체를 검토합니다. **공개 import:legacy 형식이나 실제 대상 게시글/회원 이관 완료본이 아닙니다.** 원본 HTML은 정적 source-review.sqlite에 그대로 남기고 각 본문 SHA-256, 원본 번호, 대상 slug, 작성자, 날짜, 공지 순서, 비밀 여부, 읽기/다운로드 등급 및 포인트 등 정책, 실제 첨부 해시 참조, 댓글의 원래 부모·깊이·경로를 별도 구조로 정리합니다. 확인되지 않은 대상 ID는 null입니다. 설명할 수 없는 관계나 자료 누락은 검토 플래그 또는 입력 거부로 처리합니다.

다음 명령으로 비공개 입력을 추출합니다(Linux/WSL, 승인된 0700 디렉터리와 0600 정적 검토 DB 필요).

```bash
python3 -B scripts/gnuboard5-editor-package.py extract \
  --snapshot=/private/review/source-review.sqlite \
  --source=g5-old-site --origin=https://www.example.invalid --offset=540 \
  --output=/private/review/content-review-input.json
```

추출 입력은 게시판·그룹·선택 글/댓글·첨부 검증 상태·원본 회원 ID로 구성됩니다. 실제 원본 사이트 origin과 시간대 오프셋을 확인하여 지정합니다. 비공개 경로에서 Node 24로 다음 명령을 실행합니다. WSL에서 Node를 사용하지 않는 경우 접근 제한된 파일 전달 경로를 별도로 검토합니다.

```bash
pnpm review:gnuboard5-content --input=/private/review/content-review-input.json \
  --output=/private/review/content-review.json
```

parse5와 기존 에디터 sanitizer로 안전한 미리보기 HTML/텍스트를 생성합니다. 원본 스타일·클래스·지원하지 않는 태그/속성·링크 및 이미지 의존성은 플래그로 표시하며 원문은 삭제하지 않습니다. 이미지는 번호가 있는 검토용 텍스트로 표시합니다. 이미지의 원본 URL은 SHA-256으로 식별하고 명시된 origin 또는 정확한 /data/editor/ 상대 경로만 로컬 경로 후보로 처리합니다. 외부 URL을 다운로드하거나 직접 img src에 넣지 않습니다. HTML2 공백 변환, 긴 본문/댓글, 깊은 답글, 원래 공지 순서, 제한 자료 등은 실제 이관 규칙의 추가 검증이 필요합니다. 미리보기는 원래 외형을 완전히 재현하지 않습니다.

검토 JSON의 실제 SHA-256을 확인한 후 원본 data/editor에서 참조된 고유 파일만 별도 패키지로 복사할 수 있습니다.

```bash
python3 -B scripts/gnuboard5-editor-package.py pack \
  --snapshot=/private/review/source-review.sqlite \
  --review=/private/review/content-review.json --review-sha=REVIEWED_SHA256 \
  --files-root=/private/gnuboard/data/editor \
  --output=/private/review/editor-images-package --confirm=private-editor-archive
```

최대 참조 2,000개, 개별 이미지 20,000,000 bytes, 논리 읽기/복사 예산 512MiB. 원본 해시 및 승인 검토본 해시, 안전한 경로, 링크·파일 상태, 파일 시그니처 및 복사본 SHA-256을 검사합니다. 고유 경로는 한 번씩 검사하고 같은 내용은 패키지 내부에서만 중복 제거합니다. 누락·지원하지 않는 시그니처·안전하지 않은 파일은 별도 상태로 기록하며 정상 파일만 보존합니다. 검토본의 이미지 참조와 패키지 파일 목록을 연결할 수 있습니다. 이 작업은 이미지 디코딩 검증, 악성코드 검사 또는 게시 허가가 아닙니다. 전체 원본 이미지가 있는지 여부는 all_local_sources_present로 표시합니다.

같은 snapshot/review/review-sha/output 인수로 pack 대신 verify를 사용하면 독립적으로 매니페스트/완료 표식과 모든 보존된 객체를 재검증합니다. 기존 출력은 덮어쓰지 않습니다. 원본 및 이 검토 자료는 비공개로 보존하고 Git/웹 루트/운영 R2에 넣지 않습니다. 실제 대상 글/댓글/회원/첨부 ID, 인라인 이미지 URL 치환, 원본 권한 정책의 구현 및 검증은 후속 작업입니다.

### 12. 전체 자료의 실제 대상 DB 비공개 스테이징

`0032_legacy_private_review.sql`과 `pnpm stage:legacy-private`는 승인된 본문/댓글 검토, 회원 목록, 첨부 및 에디터 이미지 매니페스트를 서로 대조하고 최신 스키마의 신뢰할 수 있는 CloudBoard 로컬 SQL 백업에서 별도의 대상 SQLite를 생성합니다. 이전 단계의 검토 JSON을 또 만드는 작업과 달리 실제 boards 및 board_groups 행을 생성하고, 원문/작성자/깊은 댓글/첨부·이미지 참조를 해당 게시판의 실제 ID에 연결합니다. 다만 일반 posts/comments/users/attachments 테이블의 활성 자료로 가져오는 기능은 아닙니다.

입력은 앞선 단계에서 검증한 원본 추출 JSON, 회원 roster JSON, 첨부·이미지 package manifest.json 및 complete.json입니다. 원본 snapshot SHA-256의 일치, 본문 검토의 재계산 해시, 각 승인 매니페스트와 회원 목록의 SHA-256, 원래 참조 개수와 대상 slug, 작성자별 건수 및 원본 본문 해시를 검사합니다. 실제 객체 파일의 독립 verify를 먼저 실행해야 합니다. 이 명령은 객체 본체를 다시 복사하거나 R2에 올리지 않습니다.

```powershell
pnpm stage:legacy-private --snapshot=D:/private/target.sql --content=D:/private/content-review-input.json --roster=D:/private/member-roster.json --attachment-manifest=D:/private/attachments-package/manifest.json --attachment-complete=D:/private/attachments-package/complete.json --image-manifest=D:/private/editor-images-package/manifest.json --image-complete=D:/private/editor-images-package/complete.json --review-sha=REVIEWED_CONTENT_SHA256 --roster-sha=REVIEWED_ROSTER_SHA256 --attachment-sha=REVIEWED_ATTACHMENT_SHA256 --image-sha=REVIEWED_IMAGE_SHA256 --actor=1
```

기본은 메모리 검토입니다. 승인된 해시를 실제 64자리 소문자 값으로 바꾸고 새 파일에 `--output=D:/private/target-review.sqlite --confirm=stage-private`를 추가하면 원본 백업을 변경하지 않고 새 SQLite를 생성합니다. Windows에서는 비공개 상위 폴더 ACL을 먼저 설정합니다. Linux 파일 권한 0600. 검토본을 운영 DB로 덮어쓰면 안 됩니다.

실제 대상 게시판은 비활성/등급10/업로드0/검색 비활성, 빈 비공개 그룹으로 생성합니다. 별도 legacy_review_* 테이블은 원문(신뢰할 수 있는 원본이지만 렌더링 금지), 안전한 검토 미리보기, 원본 회원·정책·공지·부모 답글, 파일 해시 및 이미지 참조 상태를 보존합니다. 최대5개 배치/게시판20/회원5000/글5000/댓글15000/첨부 패키지100/이미지 참조2000. 이 상태에서는 정상 글 작성·이동, 공개, 그룹 회원 부여 및 검토 데이터 직접 삭제를 차단합니다. 기존 사이트의 사용자, 글·댓글, 설정, 포인트, 세션, 일반 첨부 및 저장 용량은 그대로 유지합니다. 저장 객체는 로컬 패키지 참조일 뿐이며 실제 R2 공간을 차지하지 않습니다. 동일 배치 재실행은 멱등, 다른 해시 또는 slug 충돌은 거부합니다.

오프라인 함수 bindReviewedMember/revokeReviewedMember는 관리자가 실제 신원을 별도로 검증한 기존 활성 이메일 인증 회원과 원본 일반 회원의 일대일 대응을 기록/철회합니다. 검토 증거의 SHA-256은 검토 결과의 기록이지 신원 인증 자체가 아닙니다. 원본 관리자·탈퇴·차단 등 수동 검토 대상은 이 일반 회원 대응으로 연결하지 않습니다. 자동 가입, 이메일/비밀번호/역할/포인트 승계, 로그인 권한 부여 없음. 실제 승격 전에 계정과 검토 증거를 다시 확인해야 합니다. 공개 승격 및 기존 관리자 대응은 별도 구현이 필요합니다.

백업 검증기는 검토 배치 수량, 본문 해시, 게시판 비공개 상태, 부모 댓글 및 첨부 관계를 검사합니다. 이 단계의 생성 완료는 공개 이관 완료가 아닙니다. 대상 게시판 ID는 사용한 로컬 백업에 따라 달라지며 실 운영 ID로 가정해서는 안 됩니다. 실제 운영 이관은 아직 지원하지 않으며 누락 이미지/외부 이미지/권한 및 재인증/원본 HTML 렌더링 검토와 안전한 승격·파일 적용 작업이 필요합니다.

### 13. 회원 대응 승인과 일반 서비스 테이블 적용 검증

0033은 기존 0032 검토본의 보존된 회원을 실제 활성 계정과 명시적으로 연결하는 기능을 추가합니다. 일반 회원은 활성 이메일 인증 일반 회원으로만, 원본 10등급 관리자 중 유일한 검토 사유가 source_privileged인 계정은 기존 활성 관리자로만 연결합니다. 관리자 연결은 기존 관리자 권한을 부여하거나 변경하지 않습니다. 원본 탈퇴/차단/기타 검토 사유는 보류합니다. 계정 아이디·이메일·비밀번호 해시·권한·활성 및 인증 상태·가입시간 변경 시 대응은 자동 철회되며 감사 기록의 actor는 영향을 받은 계정입니다. 증거 해시는 실제 신원 인증을 대신하지 않습니다.

```powershell
pnpm reconcile:legacy upgrade --review=D:/private/old-review.sqlite --review-sha=REVIEWED_FILE_SHA256 --output=D:/private/new-review.sqlite --confirm=stage-private
```

upgrade는 정확한 0032 스키마만 0033 새 파일로 복제·검증합니다. 기존 검토본은 변경하지 않습니다. 운영 SQL이나 R2에 접근하지 않습니다. 입력 파일들은 신뢰할 수 있는 정적 로컬 파일이어야 하며 Windows에서는 비공개 상위 폴더 ACL을 별도로 설정합니다.

실제 신원 확인을 별도로 수행한 운영자가 아래 형식의 승인 파일을 준비합니다. 값은 예시이며 실제 증거와 대상 ID를 확인하기 전에는 연결하지 않습니다.

```json
{
  "format": "cloudboard-reviewed-identities-v1",
  "source": "g5-old-site",
  "review_digest": "REVIEWED_BATCH_SHA256",
  "operations": [
    {"action":"link","source_id":"old_member","user_id":2,"kind":"member","evidence_sha256":"REVIEWED_EVIDENCE_SHA256"}
  ]
}
```

```powershell
pnpm reconcile:legacy identity --review=D:/private/new-review.sqlite --review-sha=REVIEWED_FILE_SHA256 --mapping=D:/private/approved-identities.json --mapping-sha=REVIEWED_MAPPING_SHA256 --actor=1
```

기본은 복제본 검토만 수행합니다. 실제 새 검토 SQLite를 생성하려면 `--output=D:/private/linked-review.sqlite --confirm=stage-private`를 추가합니다. action=revoke는 기존 대응과 정확히 일치하는 증거/ID를 요구합니다. 최대 5000개 명시 작업을 원자적으로 수행하고 중복, 잘못된 대응, 증거 불일치는 배치 전체를 거부합니다. 기존 인증 정보와 사용자 행은 변경되지 않습니다.

```powershell
pnpm reconcile:legacy materialize --review=D:/private/linked-review.sqlite --review-sha=REVIEWED_FILE_SHA256 --source=g5-old-site --batch-sha=REVIEWED_BATCH_SHA256 --offset=540 --actor=1
```

엄격한 기존 G5 컨버터를 재사용하여 원문을 검증합니다. 검토본의 미리보기 HTML을 그대로 게시하지 않고, 시간대 및 원본 관계를 확인하고 비밀/제한 자료·첨부/인라인 이미지·미지원 HTML·다단계 댓글·추가 필드를 포함한 스레드 전체를 보류합니다. 남은 완전한 스레드도 모든 작성자에 대한 검토 연결이 있어야 합니다. `--snapshot=D:/private/original-target.sql` 추가 시 실제 대상 백업에서 동일한 관리자 및 작성자 계정인지 확인하며 기존 일반 글/댓글 이관 엔진을 메모리에서 실행합니다. 운영 DB에서 사용자 이름/이메일만으로 연결하지 않습니다. 비밀번호 해시 비교는 로컬 메모리에서만 수행되며 출력하지 않습니다.

새 대상 파일이 필요하면 `--output=D:/private/service-review.sqlite --confirm=stage-private-complete`를 사용합니다. 전체 선택 자료가 지원되지 않으면 거부합니다. 명시적으로 부분 검증을 원하는 경우에만 stage-private-subset을 사용합니다. 원본 대상 백업은 비공개 검토 게시판 생성 이전의 정확한 대상 계정이 있는 신뢰 백업이어야 하며 최신 스키마가 필요합니다. 검토본과 다른 계정 상태의 백업은 거부합니다. 새 출력에는 일반 posts/comments와 별도 legacy_review_service_stages 검토 및 대응 증거 집계 해시가 기록되며, 비활성 등급10/빈 비공개 그룹을 유지합니다. 공개·일반 작성·이동·본문 수정·삭제 및 대응표 삭제를 보호 규칙으로 차단합니다. 공개 해제 기능은 제공하지 않습니다. 부분 출력은 원본 전체 이관본이 아니므로 운영 DB를 교체하지 마세요. 누락·제한 자료 및 파일 적용, 최종 공개 승인은 후속 작업입니다.

### 검토된 첨부 및 서식 적용 (0034)

0032/0033 검토 SQLite를 새 경로로 업그레이드한 후 materialize에 `--media=reviewed-attachments`를 추가하면 공개 가능한 원본 정책과 스레드, 정확한 첨부 개수·해시·슬롯·파일명을 확인한 글에 한해 정식 테이블의 비공개 검토 행과 첨부 요구 행을 생성합니다. 일반 업로드 정책을 바꾸지 않으며, 이 단계에서 파일 본체를 쓰지 않습니다.

`--presentation=reviewed-normalization`은 명시적으로 선택해야 합니다. 안전한 범위의 글꼴·크기·색상과 일부 클래스, LTR 방향, 링크 표시 속성 등을 제거 또는 정규화할 수 있으므로 원본과 시각적으로 동일하다고 보장하지 않습니다. 이미지, 실행성 속성, 숨김/위치 변경 CSS 및 미지원 태그·속성을 포함한 본문은 보류합니다. 원본 데이터는 변경하지 않습니다.

출력 경로 없이 미리보기하면 현재 작성자 연결까지 끝난 대상의 `presentation_normalizations`에 변경 종류와 원본/변환 해시가, `presentation_approval_sha256`에 전체 변경 목록의 승인 값이 반환됩니다. 실제 적용 전 목록과 원본 표현을 검토하고 해당 값을 `--presentation-sha=APPROVED_SHA256`으로 전달합니다. 서식 변경이 없다면 이 인수를 지정하지 않습니다. 승인 불일치, 원문/작성자/날짜/공지/전체 댓글 및 부모 관계 불일치는 거부합니다. 부분 적용은 `--confirm=stage-private-subset`으로 별도 승인해야 합니다.

```powershell
pnpm reconcile:legacy materialize --review=D:/private/linked-review.sqlite --review-sha=REVIEWED_FILE_SHA256 --source=g5-old-site --batch-sha=REVIEWED_BATCH_SHA256 --offset=540 --actor=1 --media=reviewed-attachments --presentation=reviewed-normalization
# 위 결과와 원본을 확인한 뒤 동일한 인수에 추가:
# --snapshot=D:/private/original-target.sql --output=D:/private/service-review.sqlite --confirm=stage-private-subset --presentation-sha=APPROVED_SHA256
```

파일 본체는 기존 첨부 intake 도구로 별도 적용합니다. 원본 패키지 전체를 검증한 뒤 서비스 검토본의 변경 불가능한 첨부 요구 행만 정확히 선택합니다. 전체 패키지에서 제외되는 파일 개수도 출력합니다. 다른 게시글이나 제한 자료의 파일을 임의로 연결할 수 없습니다. 기존 일반 첨부 테이블과 업로드 제한은 그대로 유지하며 관리자 전용 로컬 미러/예약 행을 사용합니다.

```powershell
node scripts/legacy-attachment-intake.mjs --snapshot=D:/private/service-review.sqlite --package=D:/private/attachments-package --source=g5-old-site --manifest-sha=ORIGINAL_ATTACHMENT_MANIFEST_SHA256 --batch-sha=TARGET_LEGACY_IMPORT_DIGEST --actor=1 --output=D:/private/service-intake --confirm=stage-reviewed-files
```

출력 및 확인 인수를 생략하면 미리보기합니다. 대상 배치 해시는 검토 원본 배치 해시가 아니라 새 대상의 `legacy_import_batches.digest`입니다. 같은 인수에 `--resume=yes` 또는 `--cancel=yes`를 붙여 재개/취소합니다. 취소는 새 로컬 미러와 예약만 정리하고 서비스 게시글의 요구 행은 남겨 누락 상태를 확인할 수 있도록 합니다. 운영 R2/D1에 실제 전송하지 않으며 기존 사이트에는 공개하지 않습니다.

### 인라인 이미지 요구 행 (0035)

기존 0032~0034 검토 DB는 upgrade로 새 0035 파일을 생성합니다. materialize에 `--image-package=ABSOLUTE_PRIVATE_DIR --image-manifest-sha=ORIGINAL_APPROVED_SHA256`를 함께 지정하면 원본 에디터 패키지의 매니페스트·완료 표식과 검토 DB의 참조를 대조하고 모든 고유 객체의 SHA-256을 재검증합니다. 현재 일반 에디터의 PNG/JPEG/WebP 검사기(개별5MB, 가로·세로4096px, 애니메이션 제외)를 그대로 사용합니다. 패키지 최대2000참조/512MiB, 객체 하나씩 읽고 동일 해시는 한 번 검사합니다. 검사는 파일 구조·크기 검사이며 전체 디코딩 및 악성코드 검사는 아닙니다.

```powershell
pnpm reconcile:legacy materialize --review=D:/private/linked-review.sqlite --review-sha=REVIEWED_FILE_SHA256 --source=g5-old-site --batch-sha=REVIEWED_BATCH_SHA256 --offset=540 --actor=1 --media=reviewed-attachments --presentation=reviewed-normalization --image-package=D:/private/editor-images-package --image-manifest-sha=ORIGINAL_APPROVED_SHA256
```

원본 게시글의 실제 이미지 태그 및 URL 해시·참조 순서·alt와 검증된 객체가 정확히 일치해야 합니다. 글당 최대10개이며 누락·외부·위험한 속성·미지원 서식은 스레드 전체를 보류합니다. 폭/높이 표시 속성 제거는 서식 정규화 옵션이 필요합니다. 같은 파일을 여러 번 사용하는 경우 각각의 순서를 보존합니다.

비공개 일반 posts/comments 적용 시 이미지가 들어갈 위치에는 충돌 방지 대기 표식을 넣고 `legacy_service_image_requirements`에 실제 대상 게시글 ID, 순서, 원본 URL/파일 SHA, 크기·MIME·alt, 매니페스트 해시 및 표식을 불변 행으로 기록합니다. 적용 엔진은 이를 독립 재계산하며 `--presentation-sha` 승인은 이미지 요구 목록의 해시까지 포함합니다. 저장된 대상의 일반 글/댓글/그룹은 계속 비공개이며 원본 이미지 URL을 출력하지 않습니다. 백업 검증은 대상 글 대응·수량·바이트·해시·표식 및 기존 sanitizer를 이용한 같은 글 이미지 ID 렌더링 모의 검사를 수행합니다. 모의 ID는 실제 DB 파일 ID가 아닙니다.

이 단계는 실제 이미지 저장 용량 예약, 일반 attachments 행 등록, R2 전송, 운영 미디어 URL 발급 또는 공개 승격을 하지 않습니다. 본체와 실제 ID 연결·실패 복구·최종 승인 절차가 필요하며 일반 에디터의 10이미지/5MB와 파일 업로드20MB 정책은 변경하지 않습니다.

### 실제 인라인 이미지 로컬 적용 (0036)

검토 DB 0032~0035는 upgrade로 새 0036 파일을 생성합니다. 먼저 승인된 작성자 연결 및 materialize 결과로 정상 서비스 테이블과 이미지 요구 행을 가진 비공개 SQLite를 준비합니다. 일반 게시글/댓글 테이블에 연결된 대상이 있어야 합니다. 신원 확인 없이 원본 회원을 합성 계정에 대응시키지 않습니다.

```powershell
pnpm intake:legacy-images --snapshot=D:/private/service-review.sqlite --snapshot-sha=SERVICE_FILE_SHA256 --review=D:/private/linked-review.sqlite --review-sha=SOURCE_REVIEW_FILE_SHA256 --package=D:/private/editor-images-package --manifest-sha=ORIGINAL_IMAGE_MANIFEST_SHA256 --source=g5-old-site --batch-sha=TARGET_LEGACY_IMPORT_DIGEST --actor=1
```

기본은 읽기 전용 계획 검증입니다. 대상 배치 해시는 실제 대상 DB의 legacy_import_batches.digest입니다. 승인 원본 검토 배치와 대상 서비스 배치, 본문/표식·이미지 참조 및 파일 해시를 독립 재검증합니다. 작업자가 확인 후 `--output=D:/private/image-intake --confirm=stage-local-images`를 추가하면 **새 디렉터리**에 review.sqlite, 격리 로컬 R2 persistence인 r2/, complete.json을 생성합니다. 운영 DB, 운영 R2, 기존 persistence를 사용하지 않습니다. Windows에서는 입력 및 출력 상위 디렉터리 ACL을 미리 제한해야 합니다.

기존 첨부 용량 예약/글당10개/20MB DB 제약을 유지합니다. 별도 관리자 전용 이미지 요구에 일치하는 pending 첨부만 비공개 보드의 upload_count=0 상태에서 허용합니다. 이미지는 기존5MB/4096px 상한 및 동일 글의 요구 목록을 검사합니다. R2 put/get SHA-256·MIME·크기를 확인하고 실제 ID 연결 후 활성화합니다. 정규화된 HTML을 기존 renderer에서 재검사하고 대기 표식만 실제 same-post media 경로로 대체합니다. 글 작성자·날짜·권한·원본은 보존합니다. 일반 파일은 기존 별도 intake/예약 방식이며 동일 글에도 공존할 수 있습니다. 이전 일반 파일 미러가 있으면 따로 보존하세요. 이미지 출력의 r2/에는 이번 이미지 객체만 저장됩니다. 일반 파일 미러와 이미지 R2를 통합한 운영 배포본은 아닙니다.

새 출력 DB의 전체 이미지 요구는 모두 연결되거나 전혀 연결되지 않아야 합니다. 백업 검증기는 요구·첨부 ID·원문 템플릿·렌더링 결과·용량을 대조합니다. 로컬 R2는 writer 종료 후 새 Miniflare 인스턴스로 모든 파일을 읽어 해시를 다시 검증합니다. 완료 영수증은 검증 후에만 기록합니다. 정상 예외는 DB 롤백 및 새 출력 디렉터리 삭제로 처리합니다. 강제 종료 시 완료 영수증 없는 출력은 미완성으로 간주하고 검토 후 폐기하고 새 경로에서 재시도합니다. 기존 출력 덮어쓰기/미완성 출력 재개는 제공하지 않습니다. 기존 회원/게시판의 공개 승격 및 원격 업로드는 별도 작업입니다.

### 통합 이전 실행 (0037)

0037의 `--deep-comments=preserve` 옵션은 검토 DB 원본의 실제 부모 댓글 관계를 최대 10단계까지 보존합니다. 원본 답글 경로, 동일 게시글, 부모 존재, 시간 순서 및 순환 여부를 검증하고 부모부터 생성합니다. 명시적으로 승인한 로컬 이관 트랜잭션의 원본 대응 댓글만 예외이며, 일반 댓글의 한 단계 답글 제한은 변경하지 않습니다. 서식 정규화 옵션은 h1→h2, 기본 목록 시작 번호, 제한된 목록 글꼴·색상·배경색·밑줄 표현도 지원합니다. 외형 변화는 승인 해시에 포함되고 원문은 보존합니다.

반복 중간 파일 생성 대신 `pnpm migrate:legacy` 한 번으로 업그레이드, 명시 승인 회원 대응, 다단계 댓글/HTML/첨부/인라인 이미지 변환을 통합 검토합니다.

```powershell
pnpm migrate:legacy --review=D:/private/source-review.sqlite --review-sha=APPROVED_SOURCE_FILE_SHA256 --source=g5-old-site --batch-sha=APPROVED_SOURCE_BATCH_SHA256 --offset=540 --actor=1 --file-package=D:/private/attachments-package --file-manifest-sha=APPROVED_FILE_MANIFEST_SHA256 --image-package=D:/private/editor-images-package --image-manifest-sha=APPROVED_IMAGE_MANIFEST_SHA256
```

필요할 때 검증된 대응 목록 `--mapping=D:/private/approved-identities.json --mapping-sha=APPROVED_MAPPING_SHA256`을 추가합니다. 기본 미리보기는 원본 호환 수량, 연결된 작성자 및 실제 준비 수량을 구분하고, 영구 중간 검토본을 만들지 않습니다. 미리보기는 대상 운영 계정 확인이나 일반 첨부 본체 전송을 의미하지 않습니다. 출력은 동일 승인 자료에 `--snapshot=D:/private/original-target.sql --snapshot-sha=APPROVED_TARGET_SHA256 --output=D:/private/final-review --confirm=stage-private-complete` 및 필요 시 `--presentation-sha=APPROVED_SHA256`을 추가합니다. 대상 SQL은 신뢰할 수 있는 최신 스키마의 로컬 백업이어야 합니다. 원본과 대상 계정 대응 검증은 기존 도구와 동일합니다. 전체 자료를 변환할 수 없으면 complete 모드는 실패하고, 명시 stage-private-subset은 로컬 일부 검증 전용입니다.

새 출력에는 최종 review.sqlite, 검증된 이미지가 있으면 image-r2/, 일반 첨부가 있으면 attachment-objects/, 완료 complete.json만 남깁니다. 각각의 로컬 저장 형식은 기존 도구와 동일하며 두 저장소를 운영 R2에 병합한 배포본은 아닙니다. 실제 파일 요구·연결·예약 및 DB 무결성 검사 후에만 완료 영수증이 생성됩니다. 임시 작업은 비공개 상위 폴더에서 수행하고 정상 종료 및 일반 예외 시 삭제합니다. 기존 출력 덮어쓰기 및 운영 공개는 제공하지 않습니다. 강제 종료의 미완성 폴더는 완료 영수증이 없으면 검토 후 폐기합니다. 기존 사용자/관리자 및 비밀·제한 글을 임의로 공개하거나 회원을 생성하지 않습니다.

### 비활성 회원 보존 모드 (0038)

실제 원본의 작성자를 확인할 수 없는 경우 임의로 관리자나 다른 회원에게 글을 귀속시키지 않습니다. 통합 도구에 명시적으로 `--archive-members=inactive`를 추가하면 승인된 원본 검토 DB의 전체 회원별 고유 번호, 원래 이름·등급·포인트·가입 시간·상태 메타데이터를 보존하고, 새 대상 DB에 별도의 비활성 보존용 사용자 행을 생성합니다. 원래 아이디는 `legacy_archived_members`에 보존하며 로그인용 ID와 이메일은 충돌 검증된 별도의 `legacy_` 식별자 및 `invalid.test` 주소로 구성합니다. 비밀번호나 실제 이메일 주소를 가져오지 않습니다.

이 옵션은 기존 확인된 신원 연결 또는 `--mapping`과 동시에 사용할 수 없습니다. 보존용 레코드는 모두 inactive, member, level 1, point 0, email 미인증, 메시지/알림 차단 상태입니다. 과거 관리자나 탈퇴 회원도 자동 활성화되지 않으며 기존 계정에 대한 권한·포인트·비밀번호 변경이 없습니다. DB 보호 규칙으로 보존용 계정의 일반 수정·활성화·세션·삭제 및 일반 게시판 글쓰기를 거부합니다. 원본 배치에 대한 승인된 오프라인 생성 과정에서만 비활성 작성자를 연결하고, 검토본 저장 전에 모든 배치를 비공개로 봉인합니다.

미리보기의 `archived_members`와 `attribution_mode`는 소유권이 확인된 `linked_members`와 다릅니다. 실제 원본의 일부 게시글을 정상 테이블에 옮기는 로컬 검증은 `--confirm=stage-private-subset` 및 필요한 서식 승인 해시로 실행할 수 있습니다. 기존 원본은 별도로 유지해야 하며 누락·비밀·제한 자료는 계속 보류됩니다. 이 모드는 계정 재활성화나 운영 공개를 구현하지 않으며, 최종 배포본으로 사용하면 안 됩니다.

### 빈 첨부 슬롯 및 누락 이미지 (dev.25)

통합 명령의 기존 `--file-package`와 `--file-manifest-sha`를 활용해 원본 첨부 매니페스트의 count_adjustments를 검토 DB와 대조합니다. 원본 SHA-256 및 스냅샷 일치, 선언 슬롯=실제 파일+빈 슬롯, 실제 검토 파일 수량 일치, 원본 파일 개수 불일치 플래그 없음이 모두 충족되어야 합니다. 원본 매니페스트가 없거나 달라지면 빈 슬롯 증거로 사용하지 않습니다. 일반 파일 본체의 해시 검증 및 기존 관리자 전용 예약 규칙은 유지됩니다. 개별 materialize에서도 `--media=reviewed-attachments --file-package=DIR --file-manifest-sha=SHA256`로 사용할 수 있습니다.

원래 이미지를 찾을 수 없는 경우 기본 변환은 여전히 글을 보류합니다. 비공개 검토본에서만 `--unavailable-images=placeholder`를 명시하면 검토 기록상 missing 또는 unresolved_image인 원본 이미지의 위치에 해시 기반 누락 표식과 원래 alt를 기록할 수 있습니다. 외부 URL은 호출하거나 표시하지 않습니다. 원래 이미지 원문 및 참조는 기존 원본 검토 DB에 그대로 유지됩니다. 실제 로컬 이미지는 기존 정상 객체 검사, 원래 이미지 순서 및 실제 첨부 ID를 유지하며, 미해결 이미지 위치에 임의 파일을 연결하지 않습니다. 위험 속성, 해시 불일치, 기존 HTML/이미지 수량 제한은 계속 거부합니다.

누락 표시가 포함되면 `unavailable_images`와 `unavailable_image_posts`를 보고하고 complete는 false입니다. 명시적 stage-private-subset과 정확한 서식 승인 해시가 필요하며, 실제 파일 복원이나 공개 승격을 의미하지 않습니다. 개별 이미지 intake에도 동일 옵션을 전달해야 원본 증명을 재계산할 수 있습니다.

### 검증 및 남은 범위

`node --experimental-strip-types --test tests/gnuboard5-converter.test.mjs tests/gnuboard5-rich-files.test.mjs tests/legacy-private-stage.test.mjs`, `node scripts/bench-gnuboard5-converter.mjs`, `node scripts/bench-gnuboard5-rich-files.mjs`. 합성 G5 SQL 덤프와 실제 Wrangler 로컬 SQL 백업을 연결하고 HTML 서식 및 로컬 첨부 검사를 검증합니다. 실제 사이트 자료는 비공개 검토본에서 호환 여부를 확인하며, 작성자 연결 및 공개 승인 전에는 운영에 적용하지 않습니다. 미지원 HTML/인라인 이미지, 신규 회원 이전 및 재인증, 포인트, 제한 글, 모든 정책/메타데이터, 대형 배치 분할 및 원격 적용은 후속 개발·검증이 필요합니다.

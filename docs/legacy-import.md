# 기존 게시판 공개 텍스트·안전한 HTML 데이터 이관 — 오프라인 검토판

## 대상과 제한

그누보드5 원본 SQL 덤프의 공개 텍스트 변환은 별도 [그누보드5 컨버터](gnuboard5-converter.md)를 먼저 실행하세요. 본 이관 도구 자체는 여전히 정규화 JSON만 받습니다.

이 도구는 **CloudBoard의 신뢰할 수 있는 현재 개발 스키마의 로컬 Wrangler SQL 백업**을 복원한 격리 DB에 공개 텍스트와 제한된 안전한 HTML 자료를 추가합니다. 기존 DB를 직접 열어 변경하거나 Cloudflare에 연결하지 않습니다. 결과는 새 SQLite 검토 파일이며, D1 운영 DB에 자동 적용할 수 있는 배포 패키지는 아닙니다.

- 게시판 최대 20개, 글 5,000개, 댓글 15,000개, 작성자 매핑 5,000명, JSON 입력 각각 16MiB, SQL 백업 64MiB. 기존 그룹/게시판을 포함해 각 100개, 이관 소스 최대 20개.
- 공개 텍스트 및 제한된 안전한 HTML 게시글, 일반 텍스트 댓글을 지원합니다. HTML은 cloudboard-public-rich-v1 형식에서만 허용되며 format=html, body_html=정규화 HTML, body=동일 HTML의 정규화 일반 텍스트를 모두 요구합니다. 현재 렌더러 검사와 동일한 정규화 결과가 아니면 거부합니다. 기존 cloudboard-public-text-v1의 해시 및 필드 구조는 유지합니다. 댓글은 원댓글과 1단계 답글까지. 원본 번호는 별도 이관 대응표에 기록하고 새 내부 ID를 발급합니다.
- 회원 번호는 운영자가 정확한 기존 활성 일반 회원에 매핑해야 합니다. 자동 회원 생성, 이름/메일 일치에 의한 자동 연결, 비밀번호/해시 가져오기, 비활성 회원이나 관리자 계정으로의 매핑은 지원하지 않습니다.
- 명시적 cloudboard-public-notices-v1 형식은 공개 공지 상태를 함께 보존합니다. 기존 일반/HTML 형식에서는 pinned=true를 거부합니다. 일반 회원의 직접 고정글 작성 제한을 그대로 유지하고, 오프라인 이관의 확인된 활성 관리자만 이번 트랜잭션에 생성한 글을 별도로 고정합니다. 생성·수정 날짜와 원본 작성자를 변경하지 않으며 고정 상태도 대응표의 배치 해시에 포함됩니다. 배치 감사 기록을 사용하고 원래 공지 정렬 순서까지 유지하지는 않습니다.
- 제한/비밀/삭제 게시글, 지원 범위를 벗어난 HTML, HTML 댓글, 첨부파일, 다단계 게시글 답글, 포인트·쪽지·추천·회원 기록은 지원하지 않습니다. 지원하지 않는 명시된 데이터는 전체 이관을 중단합니다.
- 그누보드 원본 MySQL 덤프나 테이블을 직접 해석하지 않습니다. 원본 서비스에서 게시판·글·댓글의 실제 공개 범위와 첨부 유무를 확인하고 아래 JSON 구조로 정규화해야 합니다. 제한 콘텐츠를 공개로 표시하거나 첨부가 있는 글을 첨부 없음으로 표시해 이관하지 마세요. 텍스트 변환 및 누락 검토는 운영자의 책임입니다.
- 작성자 매핑은 대상 계정의 실제 소유자 확인과 콘텐츠 이관 권한이 전제입니다. 이관 결과는 우선 최고관리자 검토 전용으로 유지합니다.

## 입력 예시

아래 내용은 예시이며 실제 사용 시 원본 시스템에서 허가받은 자료와 정확한 매핑을 사용하세요. 원본 ID가 게시판마다 반복되면 게시판 식별자를 붙여 소스 내에서 유일하게 만듭니다. 날짜는 UTC Unix 초입니다. 제목 150자, 본문 20,000자, 댓글 4,000자 한도.

`legacy.json`:

```json
{
  "format": "cloudboard-public-text-v1",
  "source": "old-community",
  "boards": [
    {"id":"old-free","slug":"archive-free","name":"기존 자유게시판","visibility":"public"}
  ],
  "posts": [
    {
      "id":"free-1","board_id":"old-free","author":"old-member-1",
      "title":"이전 게시글","body":"원본 일반 텍스트",
      "created_at":1735689600,"updated_at":1735689600,
      "visibility":"public","format":"text","attachment_count":0,"pinned":false
    }
  ],
  "comments": [
    {
      "id":"free-2","post_id":"free-1","author":"old-member-2",
      "body":"원본 댓글","created_at":1735689660,"parent_id":null,
      "visibility":"public","format":"text"
    }
  ]
}
```

`author-map.json`:

```json
{
  "format": "cloudboard-author-map-v1",
  "source": "old-community",
  "authors": [
    {"source_id":"old-member-1","user_id":2},
    {"source_id":"old-member-2","user_id":3}
  ]
}
```

한 원본 작성자는 하나의 현재 회원으로 명시적으로 연결하며, 다른 작성자끼리 같은 회원으로 병합하지 않습니다. 입력에 쓰이는 작성자는 누락 없이 매핑하고 사용하지 않는 매핑도 제거해야 합니다. 글/댓글 관계가 끊겼거나 잘못된 날짜·중복 ID가 있으면 실패합니다.

## 검토 절차

1. 현재 개발 마이그레이션까지 적용한 신뢰할 수 있는 **로컬** SQL 백업을 준비합니다. 백업 원본과 JSON은 Git에 추가하거나 공개 공유하지 않습니다.
2. 다음 명령은 메모리에서 실제 이관을 수행하고 DB 무결성을 확인한 뒤 결과 건수만 출력합니다. 파일을 만들거나 운영 데이터를 바꾸지 않습니다.

```powershell
pnpm import:legacy --snapshot=D:/private-import/current.sql --input=D:/private-import/legacy.json --mapping=D:/private-import/author-map.json --actor=1
```

3. 결과 건수 및 대상 계정을 확인한 후 명시적인 stage-only 확인을 추가하면 존재하지 않는 새 파일에만 복제본을 저장합니다.

```powershell
pnpm import:legacy --snapshot=D:/private-import/current.sql --input=D:/private-import/legacy.json --mapping=D:/private-import/author-map.json --actor=1 --output=D:/private-import/review.sqlite --confirm=stage-only
```

실제 SQLite 결과에는 원본 백업에 들어 있던 인증·회원 정보가 포함될 수 있으므로 소유자만 접근하는 별도 로컬 폴더에 저장하세요. Windows에서는 폴더 접근 권한을 미리 제한하세요. 이미 존재하는 출력은 덮어쓰지 않습니다.

4. 새 그룹은 제한 상태, 게시판은 비활성 및 10등급으로 생성됩니다. 일반 회원에게 공개되지 않으며 기존 게시판의 접근 정책은 그대로입니다. 신규 글의 자동 포인트 지급은 없고 이관 댓글의 알림은 오프라인 트랜잭션 안에서만 억제합니다. 원래 알림 설정은 복원합니다. 기존 스팸/작성 SQL 제약은 유지하며, 해당 제약에 걸리는 원본은 실패합니다. 과거 콘텐츠의 실제 공개 적합성·권리·금지어 등 검토를 대체하지 않습니다.
5. 기존 소스와 동일한 정규화 자료의 재실행은 이미 기록된 소스에서 중복 생성을 하지 않습니다. 내용 또는 작성자 매핑이 달라지면 거부합니다. 원본 복사본 자체가 이관 기록을 포함해야 이 멱등 검사가 적용됩니다. 다른 배치는 새 소스 식별자와 충돌하지 않는 게시판 슬러그를 사용해야 합니다.
6. 결과를 운영 DB로 반영하거나 게시판을 공개하는 작업은 별도의 승인, 백업, 마이그레이션·권한 검증 및 복구 계획이 필요합니다. 현재 도구는 운영 반영이나 외부 DB 접속 기능을 제공하지 않습니다.

## 검증

`node --experimental-strip-types --test tests/legacy-import.test.mjs`

`node scripts/bench-legacy-import.mjs`

CI는 로컬 Wrangler SQL 백업을 실제로 생성하고, 검토용 이관·SQLite 복원 검증을 수행합니다.

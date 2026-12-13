# CloudBoard 기본 커뮤니티 기능 검수표 (dev.109)

그누보드형 기능을 Cloudflare Pages/D1/R2에 독립 구현한 현재 범위입니다. PHP 엔진과 전체 플러그인/스킨의 완전 호환이나 기능 1:1 복제는 목표로 하지 않습니다. 과거 README 릴리스 기록의 미구현 표시는 해당 당시 상태입니다.

| 기본 기능 | 현재 구현 | 대표 검증 |
| --- | --- | --- |
| 게시판·그룹·분류·등급·비밀글 | 생성, 수정, 숨김, 복제(설정), 공개/허용 그룹, 글별 권한 | e2e, group-access, thread-privacy |
| 회원 및 계정 | 가입, 로그인, 로그아웃, 프로필, 등급, 차단, 탈퇴·복구, 회원 검색·CSV | e2e, identity, member-search-extras |
| 글·댓글 | 작성, 수정, 삭제, 비밀댓글, 공지, 휴지통, 관리자 이동·복제. 게시글 및 댓글 답글 작성은 제거, 기존 답글 자료 보존 | e2e, community-services, thread-privacy, admin-bulk, post-reply-removal |
| 비회원 | 게시판별 공개 글/댓글 작성과 글별 비밀번호 수정·삭제 | guest-writing |
| 글쓰기 도구 | TinyMCE GPL, 서버 임시글·자동 저장, 관련 링크, 여분 필드, 작성 양식 | editor, drafts-feed, post-links, member-editor-license |
| 검색 및 발견 | 게시판·통합 검색, 최신·인기·관련 글, 최근 댓글, RSS, 인기 검색어 | search-admin, discovery, member-search-extras, drafts-feed |
| 회원 소통 | 쪽지, 알림, 스크랩, 추천·비추천, 1:1 문의, 설문 및 FAQ | communications, community-services, menu-replies-rewards |
| 포인트 | 글/댓글/투표, 등급, 내역, 만료, 유료 읽기·다운로드 | access-e2e, expiry-thumbnails |
| 파일 | R2 일반 첨부, 본문 이미지, 썸네일, 다운로드 권한·용량, 예약 정리, 이관 파일 보존 | storage, image-e2e, access-e2e, legacy-live |
| 운영 관리 | 메뉴/페이지/배너, 방문·접속·열람 통계, 감사, 신고, 금지어, 백업 검증 | site-content, stats, moderation, backup |
| 관리 위임 | 문의, 게시판·그룹 공지, 조회 메뉴, FAQ/설문 지정 항목, 게시판 표시, 회원별 통합 화면 | community-services, staff-items, board-presentation, staff-overview |
| 외부 인증·메일 | Google/Naver/Kakao 연동 코드, 인증·재설정·동의 기반 공지 메일 코드 | social-login, oauth-runtime, mail, mail-delivery |
| 기존 자료 | 원본 글·댓글·첨부·회원 기록을 별도 검증 후 서비스에 연결 | gnuboard5-converter, legacy-live, legacy-ownership |

## 범위와 남은 실증

- 기존 위임은 명시된 기능만 허용합니다. 최고관리자 권한 전체, 임의 글 삭제/이동/회원정보 수정 및 비용 설정을 위임하지 않습니다. 이번 통합 화면은 기존 권한 범위를 확대하거나 역할을 변경하지 않습니다.
- 비회원 비밀글/비밀댓글/첨부/서버 임시글은 회원 기능입니다. 게시글 및 댓글 답글 작성은 모든 사용자에게 제거했으며 기존 이관 원본의 데이터 보존 정책은 변경하지 않았습니다.
- 메일 실제 제공자 연결·발신 도메인·반송/신고 정책, 실제 OAuth 제공자 인증과 Turnstile, 실제 외부 발송 및 계정별 복구는 합성 테스트와 구분해 운영 조건에서 확인해야 합니다. 외부 계정, 비용제, DNS를 자동으로 변경하지 않습니다.
- 공개 서비스 주소의 정상 HTTP 응답 확인만으로 실제 이용자의 인증·첨부 쓰기·메일 전달·모든 모바일 브라우저 동작을 검증했다고 보지 않습니다.
- 기존 자료 중 사용자가 제외한 ROM/온라인 플레이/번역 검수 원본과 미해결·누락 파일은 자동 재이관하지 않습니다. 기존 원본 보존 및 사용자 권한을 유지합니다.
- 테마/스킨 확장 및 그누보드 PHP 플러그인 호환, 원본 서비스에 없는 새로운 권한·결제·외부 서비스는 현재 완료 범위 밖입니다.

## 확인 절차

`pnpm typecheck`, `pnpm test`, Python 컨버터 검증, 격리 D1 Pages HTTP 및 예약 Worker 검증(.github/workflows/ci.yml), 실제 Chromium의 관리자/회원 UI 검증, 운영 읽기 전용 smoke 및 GitHub Actions 확인을 구분합니다. 실제 운영 데이터 변경이 필요한 검증은 별도 안전한 테스트 환경과 명시적인 대상에서 실시합니다.

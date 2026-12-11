# Google 소셜 로그인 (기존 회원 연결)

## 현재 범위

Google OpenID Connect의 서버 측 Authorization Code + PKCE(S256) 흐름을 지원합니다. 기존 CloudBoard 일반 회원이 자신의 계정에서 연결을 시작해야 합니다. 관리자 계정, 자동 가입, 이메일 주소만 일치하는 계정의 자동 연결 및 다른 제공자는 지원하지 않습니다. 개발판의 코드와 합성 토큰 검증만 완료했으며 실제 Google 클라이언트나 서비스에는 연결하지 않았습니다.

## 설정 — 실제 활성화는 별도 승인 및 검증 필요

Google Cloud Console의 Web application OAuth 클라이언트에서 해당 사이트의 도메인 소유권, 동의 화면, 개인정보 처리 및 Google 정책 요구 사항을 확인합니다. 기존 CloudBoard 배포 및 보안 검증 조건을 먼저 충족해야 합니다.

| 환경 변수 | 의미 |
| --- | --- |
| GOOGLE_OAUTH_ENABLED | 기본 비활성. 명시적인 1만 활성 조건 |
| GOOGLE_CLIENT_ID | 해당 Web application OAuth 클라이언트 ID |
| GOOGLE_CLIENT_SECRET | 서버에만 저장하는 비밀값 |
| GOOGLE_OAUTH_ORIGIN | 실제 서비스의 정확한 origin (예: https://dcwxx.pages.dev) |

등록할 redirect URI 예: `https://dcwxx.pages.dev/auth/google/callback`. 설정 origin과 요청 origin이 정확하게 일치해야 합니다. 로컬 테스트를 위한 127.0.0.1 HTTP 외에는 HTTPS만 허용합니다. 기존 Cloudflare Pages 호스트 제한을 그대로 적용합니다. 비밀값은 환경 secret으로만 저장하며 Git, 관리자 폼, 로그, 인수인계에 기록하지 않습니다. 현재 제공자 환경 변수나 원격 설정을 추가하지 않았습니다.

공식 문서:
- https://developers.google.com/identity/openid-connect/openid-connect
- https://developers.google.com/identity/protocols/oauth2/web-server

## 계정 연결 및 해제

1. 기존 CloudBoard 비밀번호로 로그인한 뒤 등록 이메일 인증을 완료합니다.
2. 회원정보의 소셜 로그인 설정(`/account/social`)에서 현재 CloudBoard 비밀번호를 다시 확인하고 명시적으로 연결을 시작합니다.
3. Google 동의 화면에서 계정을 직접 선택합니다. Google의 서명 검증된 이메일이 현재 CloudBoard 인증 이메일과 정확히 일치해야 합니다. 계정 연결은 Google 고유 subject로 식별하며 이메일 일치만으로 로그인시키지 않습니다.
4. 연결된 일반 회원만 로그인 화면의 Google 로그인을 이용할 수 있습니다. 기존 비밀번호 로그인과 기존 계정·게시글·포인트는 보존됩니다.
5. 연결 해제는 현재 비밀번호 확인과 명시적 확인을 요구하고 해당 회원의 모든 CloudBoard 세션을 종료합니다. 이메일/이메일 인증 상태/비밀번호/회원 상태 변경 시에도 연결이 자동 해제됩니다. 차단 해제나 계정 복구 후 자동 연결되지 않습니다.

클라이언트 ID 또는 설정 origin을 변경하면 기존 연결은 새 설정에서 로그인에 사용되지 않습니다. 기존 비밀번호로 로그인하여 연결을 해제하고 정확한 새 설정에서 다시 연결해야 합니다. Google 연동을 중지해도 기존 연결 해제는 가능하며 이미 발행한 세션을 즉시 일괄 회수하는 기능은 별도입니다.

## 검증 및 비용 제한

- 시작 POST에 기존 same-origin/CSRF 제한을 사용하며 로그인은 기존 Turnstile 설정을 준수합니다. 계정 연결·해제에는 현재 비밀번호 및 현재 활성 세션을 확인합니다. 시작 요청은 IP/회원/사이트 한도, 콜백은 IP 한도를 적용합니다.
- 5분짜리 일회용 상태 레코드를 정확한 브라우저·클라이언트·연결 세션에 묶습니다. 서버의 랜덤 state와 HttpOnly CSRF 쿠키로 도메인 분리된 PKCE verifier 및 nonce를 유도합니다. 콜백은 현재 상태 레코드를 원자적으로 삭제/반환한 뒤에만 토큰을 교환합니다. 기존 계정 정보 지문 및 현재 세션을 연결 완료 시 다시 확인합니다.
- Google의 고정 HTTPS 토큰/JWKS 주소만 사용하고 리다이렉트는 거부합니다. 하나의 8초 제한과 응답별 32KiB 상한을 적용합니다. RSA 공개 키를 WebCrypto로 가져와 RS256 서명, issuer, 단일 audience, azp(존재할 때), nonce, 시간, verified email, 고유 subject를 검사합니다. 외부 공개 키 URL 또는 클라이언트 제공 토큰을 허용하지 않습니다. 제공자 호출은 자동 재시도하지 않습니다.
- 새 DB 테이블에는 해시된 subject, 클라이언트 식별값, 브라우저/상태/연결 정보 지문과 만료 시각만 저장합니다. 기존 회원 ID 및 세션과 연결합니다. Google 비밀번호, 원본 subject, ID/access/refresh token, 인증 코드, PKCE verifier는 지속 저장하지 않습니다. 새 테이블에 이메일을 중복 저장하지 않습니다. 해시된 식별자 역시 개인정보 처리 대상이 될 수 있습니다.
- 최대 5,000개 연결, 1,000개 진행 상태. 만료 정리는 예약 작업 및 새 요청 시작에서 최대 200개씩 처리합니다. 인증 응답은 no-store이며 OAuth 페이지 및 콜백에는 no-referrer를 적용합니다. OAuth 표준 콜백 URL의 일회용 코드/state가 인프라 접근 기록에 남을 수 있으므로 실제 활성화 전에 플랫폼의 로그 수집/보존 정책을 검토해야 합니다.
- `/admin/social`은 최고관리자에게 설정 형식 및 집계만 보여줍니다. 실제 클라이언트 유효성, Google 서비스 연결 및 수신 성공을 보장하지 않습니다.
- 단위 검사는 생성한 RSA 키와 모의 fetch 응답을 사용합니다. 로컬 SQLite에서 상태 소비, 연결 유일성, 권한, 세션 회수, 데이터 보존 및 한도를 검증합니다. Pages HTTP는 미설정 상태에서의 경로, 기존 로그인, 관리자/회원 권한 및 CSRF/Origin 제한을 검사합니다. 실제 Google 연결, 활성화된 전체 브라우저 로그인/연결/해제, 원격 인증 및 최종 운영 검증은 미완료입니다.
- `node --experimental-strip-types --test tests/social-login.test.ts`, `node --experimental-strip-types scripts/bench-social-login.mjs`로 재현할 수 있습니다.

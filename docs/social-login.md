# Google·네이버·카카오 소셜 로그인

## 관리자 설정

`/admin/social`에서 제공자별 Client ID, Client Secret, 사용 여부를 입력하고 현재 관리자 비밀번호로 재인증한 뒤 저장합니다. 카카오는 REST API 키와 활성화한 Client Secret을 사용합니다. 각 제공자의 개발자 콘솔에 서비스 URL과 화면에 표시된 정확한 Redirect URI를 등록합니다.

| 제공자 | 개발자 콘솔 | Redirect URI (현재 사이트) |
| --- | --- | --- |
| Google | https://console.cloud.google.com/auth/clients | https://dcwxx.pages.dev/auth/google/callback |
| 네이버 | https://developers.naver.com/apps/#/list | https://dcwxx.pages.dev/auth/naver/callback |
| 카카오 | https://developers.kakao.com/console/app | https://dcwxx.pages.dev/auth/kakao/callback |

Google은 웹 애플리케이션 OAuth 클라이언트, 네이버는 로그인 API와 이메일 제공 항목, 카카오는 로그인 활성화 및 카카오계정 이메일 제공 동의 항목을 설정해야 합니다. 실제 서비스 제공 권한, 동의 화면, 개인정보 처리방침 및 검수 조건은 각 개발자 콘솔에서 확인합니다.

기본 비활성. 저장 상태는 설정 형식만 확인하며 실제 제공자 인증을 보장하지 않습니다. 기존 Google 환경 변수(GOOGLE_OAUTH_ENABLED, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_OAUTH_ORIGIN)는 관리자가 암호화된 설정을 저장하기 전까지 호환합니다.

## 암호화 키 및 복구

- Cloudflare Pages secret `OAUTH_CONFIG_KEY`에 무작위 32바이트 키를 64자리 소문자 hex로 등록하고 실제 배포에 연결합니다. Git, vars, 로그, 공개 화면, 일반 DB 설정 조회 및 인수인계에 키를 넣지 않습니다.
- 제공자별 설정은 AES-256-GCM(무작위 96비트 IV, 제공자별 추가 인증 데이터)으로 암호화하여 기존 settings 테이블의 전용 3개 키에 저장합니다. Client Secret은 재표시하지 않으며 빈 입력은 기존 값 유지입니다. 비밀값 및 토큰을 운영 기록에 저장하지 않습니다.
- 설정 변경에는 현재 관리자 비밀번호, 활성 세션, same-origin/CSRF, 빈도 제한, 동시 변경 검사를 적용합니다. 키가 없거나 복호화에 실패하면 해당 제공자를 사용할 수 없습니다.
- DB 백업만으로 설정을 복구할 수 없습니다. 별도로 보호한 암호화 키가 필요하며 키를 분실하면 제공자 설정을 다시 입력해야 합니다. 기존 암호화 키를 임의 교체하지 않습니다.

## 계정 연결 및 해제

기존 일반 회원이 비밀번호 로그인 및 등록 이메일 인증을 완료한 뒤 회원정보의 소셜 로그인 설정에서 현재 비밀번호를 입력하고 연결 버튼을 눌러 한 제공자 계정을 직접 연결합니다. 제공자에서 반환한 이메일과 등록 이메일이 일치해야 하며, 고유 제공자 식별값으로 로그인합니다. 네이버 이메일은 인증 상태를 보증하지 않으므로 이메일만으로 계정을 연결하거나 생성하지 않습니다. 카카오 이메일 유효/인증 상태와 Google 서명·이메일 인증 상태를 검사합니다.

신규 Google·카카오 사용자는 인증된 이메일과 제공자 고유 식별값으로 일반 회원에 자동 가입합니다. 서비스의 Client ID/Secret 등록 및 활성화만 필요하며 관리자 개인 계정의 연결은 불필요합니다. 일반 가입 허용 설정과 가입 등급, 가입 포인트 및 운영자가 설정한 가입 안내 정책을 따릅니다. 별도 가입 안내가 없으면 인증 직후 로그인합니다. 일반 회원 역할로만 생성하며 기존 회원 이메일이나 과거 보존 계정에 자동 연결하지 않습니다. 비밀번호는 자동으로 만들거나 노출하지 않으며 OAuth 전용 계정은 연결된 제공자로 로그인합니다. 네이버의 연락처 이메일은 검증 상태를 보장하지 않아 기존 인증 회원 연결 방식을 유지합니다.

관리자 계정 자체의 Google 로그인도 원하는 경우에만 현재 관리자 비밀번호로 로그인한 상태에서 `/admin/social/google/link`를 열어 연결할 Google 이메일과 현재 비밀번호를 입력하고 Google 본인 인증을 완료할 수 있습니다. 입력 이메일의 해시와 Google이 서명한 인증 이메일, 제공자 고유 식별값, 기존 관리자 계정 및 현재 세션을 검증합니다. 기존 관리자 이메일이나 권한을 변경하지 않으며 관리자 세션은 기존과 같은 12시간입니다. 네이버·카카오 관리자 연결은 지원하지 않습니다.

이메일만으로 기존 계정 자동 연결, 과거 사이트 관리자 권한 자동 이전, 여러 제공자 동시 연결은 지원하지 않습니다. 기존 계정·게시글·포인트·비밀번호는 유지됩니다. 연결 해제 및 계정 보안 정보 변경 시 기존 연결과 세션을 회수하는 정책을 유지합니다. 제공자 설정을 끄거나 클라이언트 ID/origin을 바꾸면 새 소셜 로그인이 중단됩니다. 이미 발행한 세션의 일괄 회수는 별도 기능입니다. 로그인 전 별도의 동의 체크박스는 없으며, Turnstile이 필요하지 않으면 로그인 화면의 제공자 버튼이 인증을 바로 시작합니다. Google 자체 동의 화면과 기존 보안 인증은 유지합니다. 실패 메시지는 인증 요청 만료, 제공자 응답/키/서명, 설정 및 계정 충돌을 구분하며 토큰·원본 응답·비밀키를 출력하지 않습니다.

## 보안 및 검증

- 정확한 origin/콜백, 5분 일회용 상태, 브라우저/제공자/클라이언트/세션 바인딩, 현재 계정 지문 검사와 최종 설정 동시성 검사를 사용합니다. Google은 OIDC+PKCE 및 nonce, RS256 서명·issuer·audience·시간 검증을 유지합니다. 네이버와 카카오는 공식 Authorization Code 및 서버 측 Client Secret, 고정된 토큰/프로필 HTTPS API를 사용합니다.
- 제공자 요청은 리다이렉트를 거부하며 8초·응답별 32KiB 상한, 자동 재시도 없음. 원본 제공자 ID, access/refresh token, 인증 코드, 비밀번호를 지속 저장하지 않습니다. 콜백 응답은 no-store/no-referrer입니다. 실제 활성화 전에 플랫폼의 접근 기록 및 보존 정책을 검토합니다.
- 기존 5,000개 연결/1,000개 진행 상태 제한과 만료 정리, 회원/IP/사이트별 시작 제한을 유지합니다.
- 합성 키 및 모의 제공자 응답으로 암호화, 관리자 권한, 상태, 토큰/프로필 검사와 기존 연결 정책을 검증합니다. 실제 제공자 계정으로 인증하는 검증에는 운영자의 유효한 앱 등록 및 키가 필요합니다.
- `node --experimental-strip-types --test tests/social-login.test.ts`

공식 문서: https://developers.google.com/identity/protocols/oauth2/web-server · https://developers.naver.com/docs/login/api/api.md · https://developers.naver.com/docs/login/profile/profile.md · https://developers.kakao.com/docs/ko/kakaologin/rest-api

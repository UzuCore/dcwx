import {escapeHtml as e} from './security.ts';
import {link,table} from './views.ts';
import {PRESENCE_CAP,PRESENCE_SECONDS,type PresenceRow} from './online-presence.ts';
const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'});
export const presenceNotice='<p class="muted" id="presence-notice">방문 집계 사용 시 관리용 최근 접속 목록에는 IP 주소, 로그인 회원 식별자, 마지막 접속 페이지 경로와 시각을 일시적으로 저장합니다. 관리자만 볼 수 있으며, 검색어·인증 정보·개별 쪽지 주소는 저장하지 않습니다. 최근 5분만 표시하고 만료 기록은 요청 및 예약 정리 시 삭제합니다. 별도 백업 및 시점 복구의 보존 기간은 다를 수 있습니다.</p>';
export function presenceMarkup(rows:PresenceRow[]){
 const members=rows.filter(r=>r.user_id!==null).length;
 return '<section aria-labelledby="online-presence-title"><h2 id="online-presence-title">최근 접속자 목록</h2><p>전체 <strong>'+rows.length+'</strong> · 회원 '+members+' · 비회원 '+(rows.length-members)+'　'+link('/account/online','새로고침','btn secondary')+'</p>'+
 '<p class="muted">최근 '+(PRESENCE_SECONDS/60)+'분의 마지막 확인 활동입니다. 회원은 계정 단위, 비회원은 IP 단위로 표시하며 정확한 동시 접속 인원은 아닙니다. 5분 구간당 최대 '+PRESENCE_CAP+'건의 갱신이 가능하며, 집계 수치와 목록 수는 다를 수 있습니다. 갱신 제한·공유 IP·자동화·실패로 누락될 수 있습니다.</p>'+
 table(['닉네임','IP 주소','접속 페이지','마지막 활동 (KST)'],rows.map(r=>[r.user_id===null?'비회원':e(r.display_name??'회원'),e(r.ip),e(r.page_path),e(time.format(r.last_seen*1000))]))+presenceNotice+'</section>';
}

import {escapeHtml as e} from './security';
import {checkOption,form,select,button,link,table,fmtDate} from './views';
import {trendChart,activitySeries,visitSeries,operationMeter} from './admin-charts';
import {VISIT_CAP,VISIT_SECONDS,ACTIVITY_LIMIT,dayStart,type loadStats,type OperationStatus} from './stats';
import {presenceNotice} from './presence-views';
export function statsMarkup(data:Awaited<ReturnType<typeof loadStats>>,enabled:boolean,csrf:string,days:7|30){
 const t=data.rows[0],num=(n:number)=>e(n.toLocaleString('ko-KR')),peak=Math.max(1,...data.boards.map(b=>b.n));
 return form('/admin/stats',csrf,checkOption('방문 집계 및 최근 접속 목록 사용','enabled',enabled?'1':'0')+button('저장'))+
 '<p class="muted">정확한 개인 수나 동시 접속자 수가 아닙니다. 장기 방문 집계는 식별자 없이 5분 구간만 기억하는 쿠키를 사용하며 IP, 사용자 ID, 방문 경로 및 검색어를 저장하지 않습니다. 브라우저·기기·쿠키 초기화·동시 요청·자동화 트래픽에 따라 차이가 있습니다. 구간당 최대 '+VISIT_CAP+'건, 일 최대 '+(86400/VISIT_SECONDS*VISIT_CAP).toLocaleString('ko-KR')+'건의 성공 집계로 제한합니다. 비동기 수집 실패 시 서비스는 계속되며 누락될 수 있습니다. 31일 보존.</p>'+presenceNotice+ '<p>'+link('/account/online','관리자 접속자 목록','btn secondary')+' · 집계를 중지하면 최근 접속 목록도 즉시 비웁니다.</p>'+
 '<div class="metrics"><div class="metric">오늘 첫 방문 브라우저(근사)<strong>'+num(t.first_visits)+'</strong></div><div class="metric">최근 3개 5분 구간 활동<strong>'+num(data.recent.guests+data.recent.members)+'</strong></div><div class="metric">최근 비회원 / 회원 활동<strong>'+num(data.recent.guests)+' / '+num(data.recent.members)+'</strong></div></div>'+
 '<p class="muted">집계 '+(enabled?'사용 중':'중지')+' · 최근 구간 상한 도달 '+num(data.recent.capped)+'개. 중지 기간은 미수집이며 0은 방문이 없었다는 뜻이 아닙니다.</p>'+
 '<h2>일별 방문 및 회원·게시판 활동 (KST)</h2><div class="pagination">'+link('/admin/stats?days=7','7일',days===7?'active':'')+link('/admin/stats?days=30','30일',days===30?'active':'')+'</div>'+
 '<p class="muted">가입·게시글·댓글은 현재 보존된 레코드의 생성 시각 기준입니다. 삭제/차단 상태도 포함하며 완전 삭제된 기록은 포함되지 않습니다. 각 종류 최대 '+ACTIVITY_LIMIT.toLocaleString('ko-KR')+'건 최근 기록 집계.'+(data.limited.some(Boolean)?' 상한 도달: '+e(['가입','게시글','댓글'].filter((_,i)=>data.limited[i]).join(', '))+'의 이전 기록이 누락될 수 있습니다.':'')+'</p>'+
 '<div class="stats-chart-grid">'+trendChart('방문 활동 추이',data.rows,visitSeries,enabled?'기록된 5분 구간 활동 · 오늘은 집계 진행 중':'집계 중지 · 보존 기록만 표시, 0에는 미수집 포함')+trendChart('회원·게시판 활동 추이',data.rows,activitySeries,'선택 기간의 보존된 생성 기록 · 오늘은 진행 중'+(data.limited.some(Boolean)?' · 일부 이전 기록 누락 가능':''))+'</div>'+
 table(['날짜','첫 방문(근사)','비회원 활동','회원 활동','상한 구간','가입','게시글','댓글'],data.rows.map(r=>[e(fmtDate(dayStart(r.day))),num(r.first_visits),num(r.guests),num(r.members),num(r.capped),num(r.users),num(r.posts),num(r.comments)]))+
 '<div class="stats-chart-grid"><section class="chart-panel"><h2>시간대별 활동 (KST)</h2><p class="muted">선택 기간의 5분 구간 활동 합계</p>'+table(['시간','활동'],data.hours.map((n,i)=>[String(i).padStart(2,'0')+'시',operationMeter(n,Math.max(1,...data.hours))]))+'</section><section class="chart-panel"><h2>요일별 활동 (KST)</h2><p class="muted">선택 기간 합계 · 요일별 포함 날짜 수가 다를 수 있습니다.</p>'+table(['요일','활동'],data.weekdays.map((n,i)=>[['일','월','화','수','목','금','토'][i],operationMeter(n,Math.max(1,...data.weekdays))]))+'</section></div>'+
 '<div class="stats-chart-grid">'+detailPanel('브라우저별 활동',data.browsers,{edge:'Edge',firefox:'Firefox',chrome:'Chrome',safari:'Safari',samsung:'Samsung Internet',opera:'Opera',other:'기타',unclassified:'이전 미분류'})+detailPanel('운영체제별 활동',data.systems,{android:'Android',ios:'iOS / iPadOS',windows:'Windows',mac:'macOS',linux:'Linux',other:'기타',unclassified:'이전 미분류'})+'</div><p class="muted">브라우저 및 운영체제는 요청의 대략적인 분류입니다. 이전 집계에는 분류 정보가 없으며, UA 원문은 저장하지 않습니다.</p>'+
 '<h2>게시판별 생성 기록 (상위 20)</h2><p class="muted">막대는 조회 기간 내 가장 많은 기록이 있는 게시판을 기준으로 비교합니다.</p>'+table(['게시판','게시글 기록','상대 활동량'],data.boards.map(b=>[link('/admin/boards/'+b.id,b.name),num(b.n),operationMeter(b.n,peak)]));
}
function detailPanel(title:string,rows:{key:string;n:number}[],labels:Record<string,string>){
 const peak=Math.max(1,...rows.map(x=>x.n));
 return '<section class="chart-panel"><h2>'+e(title)+'</h2>'+table(['분류','활동'],rows.map(x=>[e(labels[x.key]||x.key),operationMeter(x.n,peak)]))+'</section>';
}
const dateTime=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'medium'});
const statusDate=(n:number)=>n>0?dateTime.format(new Date(n*1000)):'미확인';
export function backupMarkup(s:OperationStatus,ts:number){
 const status=!s.maintenance_at?'실행 확인 전':ts-s.maintenance_at>5400?'최근 실행 지연 — Worker 로그 확인':'최근 실행 확인';
 return '<div class="metrics"><div class="metric">자동 정리 마지막 성공<strong>'+e(statusDate(s.maintenance_at))+'</strong></div><div class="metric">D1 별도 백업 검증<strong>'+e(statusDate(s.backup_verified_at))+'</strong></div><div class="metric">검증된 SQL 크기<strong>'+e(s.backup_bytes.toLocaleString('ko-KR'))+' B</strong></div></div><p>'+e(status)+'</p>'+
 '<h2>D1 자동 시점 복구</h2><p>Cloudflare D1 Time Travel은 기본 활성화되며 무료 플랜은 최근 7일, 유료 플랜은 30일을 지원합니다. 실제 보존 범위는 Cloudflare에서 확인하세요. 이 화면에서 운영 DB를 덮어쓰거나 백업 파일을 내려받을 수 없습니다.</p>'+
 '<p>'+link('https://developers.cloudflare.com/d1/reference/time-travel/','공식 복구 안내')+'</p><h2>별도 암호화 백업 및 복원 검사</h2><p>운영 PC에서만 실행: <code>pnpm backup:create</code>. 복원 검사: <code>pnpm backup:verify</code>. Windows 사용자 계정에 묶인 DPAPI 암호화 파일이며, 다른 PC·계정에서의 복구를 보장하지 않습니다. 별도 백업은 수동입니다. D1만 포함하며 R2 객체, Git 및 배포 비밀값은 별도 관리해야 합니다.</p><p class="muted">검증 상태는 마지막 성공한 로컬 복원 검사 기록이며 현재 로컬 백업 파일의 존재 또는 운영 데이터 전체 복구를 보증하지 않습니다. 운영 복구는 점검·쓰기/cron 중단·최신 백업·R2 일관성 검사 후 운영자가 수행해야 합니다.</p>';
}

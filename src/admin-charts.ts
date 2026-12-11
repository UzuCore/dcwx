import {escapeHtml as e} from './security.ts';
import type {StorageQuota} from './storage.ts';

type Tone='mint'|'blue'|'violet';
type Point={day:number;users?:number;posts?:number;comments?:number;first_visits?:number;guests?:number;members?:number};
type Series={key:Exclude<keyof Point,'day'>;label:string;tone:Tone};
export const activitySeries:readonly Series[]=[
 {key:'posts',label:'게시글',tone:'mint'},{key:'comments',label:'댓글',tone:'blue'},{key:'users',label:'가입',tone:'violet'}
];
export const visitSeries:readonly Series[]=[
 {key:'first_visits',label:'첫 방문(근사)',tone:'mint'},{key:'guests',label:'비회원 활동',tone:'blue'},{key:'members',label:'회원 활동',tone:'violet'}
];
const fmt=new Intl.NumberFormat('ko-KR');
const count=(n:number|undefined)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:0;
const dateLabel=(day:number)=>new Date(day*86400000).toISOString().slice(0,10);
const coord=(n:number)=>Number(n.toFixed(2));
export function chartScale(values:readonly number[]){
 const step=Math.max(1,Math.ceil(Math.max(1,...values.map(count))/4));
 const magnitude=10**Math.floor(Math.log10(step));
 return Math.ceil([1,2,2.5,5,10].map(n=>n*magnitude).find(n=>n>=step)??10*magnitude)*4;
}
export function trendChart(title:string,rows:readonly Point[],series:readonly Series[],caption:string){
 const data=rows.slice(0,30).filter(r=>Number.isSafeInteger(r.day)&&Math.abs(r.day)<=1000000).sort((a,b)=>a.day-b.day);
 const n=data.length,values=series.map(s=>data.map(d=>count(d[s.key]))),maximum=chartScale(values.flat());
 const width=640,height=222,left=52,right=17,top=14,bottom=35;
 const plotWidth=width-left-right,plotHeight=height-top-bottom;
 const x=(i:number)=>coord(left+(n>1?i*plotWidth/(n-1):plotWidth/2));
 const y=(v:number)=>coord(top+plotHeight*(1-v/maximum));
 const grid=Array.from({length:5},(_,i)=>{
  const value=maximum*i/4;
  return '<line class="chart-gridline" x1="'+left+'" y1="'+y(value)+'" x2="'+(width-right)+'" y2="'+y(value)+'"/><text class="chart-axis" x="'+(left-10)+'" y="'+(y(value)+4)+'" text-anchor="end">'+e(fmt.format(value))+'</text>';
 }).join('');
 const labels=data.map((d,i)=>i===0||i===n-1||n<=7||i%Math.ceil(n/6)===0?'<text class="chart-axis" x="'+x(i)+'" y="'+(height-12)+'" text-anchor="'+(i===0?'start':i===n-1?'end':'middle')+'">'+dateLabel(d.day).slice(5).replace('-','/')+'</text>':'').join('');
 const paths=series.map((s,j)=>{
  const points=values[j].map((v,i)=>(i?'L':'M')+x(i)+' '+y(v)).join(' ');
  const dots=values[j].map((v,i)=>'<g class="chart-point"><title>'+dateLabel(data[i].day)+' · '+e(s.label)+' '+fmt.format(v)+'건</title><circle class="chart-hit" cx="'+x(i)+'" cy="'+y(v)+'" r="9"/><circle class="chart-dot" cx="'+x(i)+'" cy="'+y(v)+'" r="'+(n>14?2:3)+'"/></g>').join('');
  return '<g class="chart-series tone-'+s.tone+'"><path class="chart-line" d="'+points+'" vector-effect="non-scaling-stroke"/>'+dots+'</g>';
 }).join('');
 const legend=series.map((s,j)=>'<span class="chart-key tone-'+s.tone+'"><i aria-hidden="true"></i>'+e(s.label)+' <b>'+fmt.format(values[j].reduce((a,b)=>a+b,0))+'</b></span>').join('');
 // One date hit region reveals every series, including overlapping zero values.
 const hover=data.map((d,i)=>{
  const start=i===0?left:coord((x(i-1)+x(i))/2),end=i===n-1?width-right:coord((x(i)+x(i+1))/2);
  const boxWidth=174,boxX=x(i)+boxWidth+10<=width?x(i)+10:x(i)-boxWidth-10;
  const lines=series.map((s,j)=>'<text class="tooltip-text" x="'+(boxX+10)+'" y="'+(top+34+j*16)+'">'+e(s.label)+'<tspan x="'+(boxX+boxWidth-10)+'" text-anchor="end">'+fmt.format(values[j][i])+'</tspan></text>').join('');
  return '<g class="chart-hover"><rect class="chart-hit" x="'+start+'" y="'+top+'" width="'+coord(end-start)+'" height="'+plotHeight+'"/><g class="chart-tooltip" aria-hidden="true"><line class="chart-crosshair" x1="'+x(i)+'" x2="'+x(i)+'" y1="'+top+'" y2="'+(height-bottom)+'"/><rect class="chart-tooltip-bg" x="'+boxX+'" y="'+top+'" width="'+boxWidth+'" height="'+(32+series.length*16)+'" rx="7"/><text class="tooltip-date" x="'+(boxX+10)+'" y="'+(top+16)+'">'+dateLabel(d.day)+'</text>'+lines+'</g></g>';
 }).join('');
 return '<figure class="chart-panel"><figcaption><h2>'+e(title)+'</h2><p class="muted">'+e(caption)+'</p></figcaption><div class="chart-legend">'+legend+'</div>'+
 (n?'<div class="chart-scroll" role="region" aria-label="'+e(title)+' 그래프" tabindex="0"><svg class="trend-svg" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+e(title)+' (일별 데이터 표 참조)">'+grid+labels+paths+hover+'</svg></div>':'<p class="empty">집계된 기록이 없습니다.</p>')+
 (n&&values.every(v=>v.every(x=>x===0))?'<p class="chart-empty muted">선택 기간에 기록된 값이 모두 0입니다.</p>':'')+'</figure>';
}
export function storageGauge(q:StorageQuota|null){
 if(!q)return '<section class="chart-panel quota-panel"><h2>저장소</h2><p class="muted">예약 포함 용량 확인 불가</p></section>';
 const used=count(q.used_bytes),max=count(q.max_bytes),warning=count(q.warning_bytes),ratio=max>0?used/max*100:0;
 const percent=Math.min(100,Math.max(0,ratio)),text=max===0?'—':ratio>0&&ratio<.1?'< 0.1%':fmt.format(Number(ratio.toFixed(1)))+'%';
 const state=max===0?'unknown':used>=max?'danger':used>=warning?'warning':'normal';
 const stateText=state==='unknown'?'한도 확인 필요':state==='danger'?'저장 차단':state==='warning'?'한도 근접':'정상';
 return '<section class="chart-panel quota-panel"><div class="panel-heading"><h2>저장소</h2><span class="quota-state '+state+'">'+stateText+'</span></div>'+
 '<div class="quota-layout"><div class="quota-ring '+state+'"><svg viewBox="0 0 120 120" role="img" aria-label="저장소 예약 사용률 '+e(text)+'"><circle class="quota-track" cx="60" cy="60" r="46"/><circle class="quota-arc" cx="60" cy="60" r="46" pathLength="100" stroke-dasharray="'+coord(percent)+' '+coord(100-percent)+'" transform="rotate(-90 60 60)"/></svg><div class="quota-center" aria-hidden="true"><strong>'+e(text)+'</strong><small>사용률</small></div></div>'+
 '<div class="quota-info"><span class="muted">예약 포함 용량</span><strong>'+fmt.format(used)+' <small>B</small></strong><span class="muted">쓰기 한도</span><b>'+fmt.format(max)+' B</b><span class="muted">남은 예약 가능량</span><b>'+fmt.format(Math.max(0,max-used))+' B</b></div></div><p class="muted">CloudBoard 내부 예약량 기준 · 실제 Cloudflare 과금량과 다를 수 있습니다.</p></section>';
}
export function operationMeter(value:number,limit:number){
 const n=count(value),cap=Math.max(1,count(limit));
 return '<div class="operation-meter"><span>'+fmt.format(n)+' / '+fmt.format(cap)+'</span><meter min="0" max="'+cap+'" value="'+Math.min(n,cap)+'" high="'+Math.ceil(cap*.8)+'" optimum="0" aria-label="요청 예약 '+fmt.format(n)+' / '+fmt.format(cap)+'"></meter></div>';
}

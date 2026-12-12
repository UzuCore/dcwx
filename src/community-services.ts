import {escapeHtml as e,escapeLike} from './security.ts';
import {groupGate} from './group-access.ts';
import {extraLabel,type ExtraLabels} from './post-extras.ts';
import {settingsSection,settingsNav,radioOptions,checkOption,input,area,select,button,form,link,table,fmtDate} from './views.ts';
export type GrantKind='inquiry'|'board'|'group';
export type Grant={user_id:number;capability:GrantKind;scope_id:number};
export type Inquiry={id:number;owner_id:number;parent_id:number|null;title:string;question:string;answer:string;answered_by:number|null;created_at:number;answered_at:number|null};
export type Poll={id:number;title:string;options:string;min_level:number;enabled:number;closes_at:number;vote_count:number;choice_counts:string;reward_points:number};
export type AuthorPolicy=ExtraLabels & {body_min:number;body_max:number;write_template:string;edit_comment_limit:number;delete_comment_limit:number;search_enabled:number;gallery_preview:number;reply_enabled:number};
export const defaultAuthorPolicy:AuthorPolicy={body_min:1,body_max:20000,write_template:'',edit_comment_limit:0,delete_comment_limit:0,search_enabled:1,gallery_preview:0,reply_enabled:0,extra_label_1:'',extra_label_2:''};
export function authorPolicy(raw:Record<string,string>):AuthorPolicy|null{
 const number=(key:string,lo:number,hi:number)=>{const s=raw[key]??'';if(!/^\d{1,5}$/.test(s))return null;const n=Number(s);return n>=lo&&n<=hi?n:null;};
 const min=number('body_min',1,20000),max=number('body_max',1,20000),edit=number('edit_comment_limit',0,1000),del=number('delete_comment_limit',0,1000),search=number('search_enabled',0,1),gallery=number('gallery_preview',0,1),reply=raw.reply_enabled===undefined?0:number('reply_enabled',0,1),template=raw.write_template??'',label1=extraLabel(raw.extra_label_1??''),label2=extraLabel(raw.extra_label_2??'');
 if(min===null||max===null||min>max||edit===null||del===null||search===null||gallery===null||reply===null||label1===null||label2===null||(label1!==''&&label1===label2)||template.length>4000)return null;
 return {body_min:min,body_max:max,write_template:template,edit_comment_limit:edit,delete_comment_limit:del,search_enabled:search,gallery_preview:gallery,reply_enabled:reply,extra_label_1:label1,extra_label_2:label2};
}
export function authorPolicyFields(p:AuthorPolicy){
 const grid=(html:string)=>'<div class="form-grid">'+html+'</div>';
 return settingsSection('policy-writing','작성 제한',grid(input('본문 최소 글자 수','body_min',p.body_min,'number','required min="1" max="20000"')+input('본문 최대 글자 수','body_max',p.body_max,'number','required min="1" max="20000"')+input('수정 제한 댓글 수 (0=미사용)','edit_comment_limit',p.edit_comment_limit,'number','required min="0" max="1000"')+input('삭제 제한 댓글 수 (0=미사용)','delete_comment_limit',p.delete_comment_limit,'number','required min="0" max="1000"')))+settingsSection('policy-features','검색·표시 기능','<div class="check-grid">'+checkOption('통합 검색에 포함','search_enabled',p.search_enabled)+checkOption('갤러리 소형 원본 미리보기 사용','gallery_preview',p.gallery_preview)+checkOption('공개 글 답글 작성 허용','reply_enabled',p.reply_enabled)+'</div>')+settingsSection('policy-template','작성 양식·여분 필드',grid(input('여분 필드 1 이름 (비우면 미사용)','extra_label_1',p.extra_label_1,'text','maxlength="40"')+input('여분 필드 2 이름 (비우면 미사용)','extra_label_2',p.extra_label_2,'text','maxlength="40"'))+area('기본 작성 양식','write_template',p.write_template,'maxlength="4000"'),'여분 필드 이름은 새 글 작성 시 저장됩니다. 기존 글의 이름과 값은 보존됩니다. 개인정보를 요구하는 항목으로 사용하지 마세요.');
}
export function authorPolicyForm(p:AuthorPolicy,csrf:string,id:number){return settingsNav([['policy-writing','작성 제한'],['policy-features','검색·표시 기능'],['policy-template','작성 양식']])+form('/admin/board-policy/'+id,csrf,authorPolicyFields(p)+'<div class="settings-actions">'+button('작성 정책 저장')+link('/admin/boards/'+id,'게시판 설정','btn secondary')+'</div>');}
export function selectedBoards(fields:Record<string,string>){const ids:number[]=[];for(const [k,v] of Object.entries(fields)){if(!k.startsWith('board_'))continue;const raw=k.slice(6),id=Number(raw);if(v!=='1'||!/^[1-9]\d{0,15}$/.test(raw)||!Number.isSafeInteger(id)||ids.length>=20)return null;ids.push(id);}return ids.length?ids.sort((a,b)=>a-b):null;}
export function grantInput(kind:string,scope:number):GrantKind|null{
 return kind==='inquiry'&&scope===0?'inquiry':Number.isSafeInteger(scope)&&scope>0&&(kind==='board'||kind==='group')?kind:null;
}
export const inquiryStaffGate="EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.active=1 AND (u.role='admin' OR EXISTS(SELECT 1 FROM staff_grants g WHERE g.user_id=u.id AND g.capability='inquiry' AND g.scope_id=0)))";
export const boardStaffGate="EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.active=1 AND (u.role='admin' OR (u.level>=b.list_level AND u.level>=b.read_level AND b.enabled=1 AND "+groupGate('b.group_id','u.id',"u.role='admin'")+" AND EXISTS(SELECT 1 FROM staff_grants g WHERE g.user_id=u.id AND ((g.capability='board' AND g.scope_id=b.id) OR (g.capability='group' AND g.scope_id=b.group_id))))))";
export const inquiryAnswerSql="UPDATE inquiries SET answer=?,answered_by=?,answered_at=unixepoch() WHERE id=? AND answered_at IS NULL AND "+inquiryStaffGate+" RETURNING id";
export const staffBoardListSql="SELECT b.id,b.name,b.slug FROM boards b WHERE "+boardStaffGate+" ORDER BY b.id LIMIT 100";
export const staffPostListSql="WITH recent AS MATERIALIZED (SELECT id FROM posts INDEXED BY posts_board_recent_idx WHERE board_id=? AND deleted=0 ORDER BY id DESC LIMIT 500) SELECT p.id,p.title,p.pinned,p.bulk_revision FROM recent r CROSS JOIN posts p ON p.id=r.id CROSS JOIN boards b ON b.id=p.board_id WHERE p.deleted=0 AND p.secret=0 AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1') AND "+boardStaffGate+" ORDER BY p.id DESC LIMIT 50";
export const staffPinSql="UPDATE posts SET pinned=?,updated_at=unixepoch() WHERE id=? AND board_id=? AND bulk_revision=? AND deleted=0 AND secret=0 AND pinned<>? AND EXISTS(SELECT 1 FROM boards b WHERE b.id=posts.board_id AND (b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1') AND "+boardStaffGate+") RETURNING id";
// Check the board and grant once before scanning a bounded chronological window.
// A metadata row provides a continuation even when every row in the window is secret.
export const STAFF_NOTICE_WINDOW=500,STAFF_NOTICE_TAKE=50;
export const staffNoticeModes=['all','pinned'] as const;
export type StaffNoticeMode=typeof staffNoticeModes[number];
export function staffNoticeFilters(mode:unknown,query:unknown,before:unknown){
 if(mode!==undefined&&mode!=='all'&&mode!=='pinned'||query!==undefined&&(typeof query!=='string'||query.length>80)||before!==undefined&&(typeof before!=='string'||!/^[1-9]\d{0,15}$/.test(before)||!Number.isSafeInteger(Number(before))))return null;
 return {mode:(mode??'all') as StaffNoticeMode,q:(query as string|undefined??'').trim(),before:before===undefined?Number.MAX_SAFE_INTEGER:Number(before)};
}
export function staffNoticePageSql(mode:StaffNoticeMode,search:boolean){
 const index=mode==='pinned'?'posts_board_idx':'posts_board_recent_idx';
 return "WITH authorized AS MATERIALIZED (SELECT b.id,b.name,(b.read_cost=0 OR (SELECT value FROM settings WHERE key='points_enabled')<>'1') AS free FROM boards b WHERE b.id=? AND "+boardStaffGate+"),recent AS MATERIALIZED (SELECT id FROM posts INDEXED BY "+index+" WHERE board_id=(SELECT id FROM authorized WHERE free=1) AND deleted=0 AND id<?"+(mode==='pinned'?' AND pinned=1':'')+" ORDER BY id DESC LIMIT "+STAFF_NOTICE_WINDOW+"),visible AS (SELECT p.id,p.title,p.pinned,p.bulk_revision,0 AS boundary,NULL AS board_name FROM recent r CROSS JOIN posts p ON p.id=r.id WHERE p.secret=0"+(search?" AND p.title LIKE ? ESCAPE '\\'":"")+" ORDER BY p.id DESC LIMIT "+(STAFF_NOTICE_TAKE+1)+") SELECT * FROM visible UNION ALL SELECT 0,'',0,0,CASE WHEN COUNT(*)="+STAFF_NOTICE_WINDOW+" THEN MIN(id) ELSE 0 END,(SELECT name FROM authorized) FROM recent ORDER BY id DESC";
}
export type StaffNoticeRow={id:number;title:string;pinned:number;bulk_revision:number;boundary:number;board_name:string|null};
export function staffNoticePageArgs(board:number,actor:number,f:NonNullable<ReturnType<typeof staffNoticeFilters>>){
 return [board,actor,f.before,...(f.q?['%'+escapeLike(f.q)+'%']:[])];
}
export function staffNoticePage(rows:StaffNoticeRow[]){
 const visible=rows.filter(r=>r.id>0),posts=visible.slice(0,STAFF_NOTICE_TAKE);
 return {posts,next:visible.length>STAFF_NOTICE_TAKE?posts.at(-1)!.id:rows.find(r=>r.id===0)?.boundary??0};
}
export function staffNoticeUrl(board:number,f:NonNullable<ReturnType<typeof staffNoticeFilters>>,before=f.before){
 const q=new URLSearchParams();if(f.mode==='pinned')q.set('mode','pinned');if(f.q)q.set('q',f.q);if(before!==Number.MAX_SAFE_INTEGER)q.set('before',String(before));
 return '/staff/boards/'+board+(q.size?'?'+q.toString():'');
}
export function inquiryList(rows:Inquiry[],base:string){
 return table(['번호','제목','등록일','상태'],rows.map(r=>[e(r.id),link(base+'/'+r.id,r.title),fmtDate(r.created_at),r.answered_at?'답변 완료':'답변 대기']));
}
export function inquiryDetail(r:Inquiry){
 return '<p class="muted">'+fmtDate(r.created_at)+'</p><div class="post-body">'+e(r.question)+'</div><h2>답변</h2>'+(r.answered_at?'<div class="post-body">'+e(r.answer)+'</div><p class="muted">'+fmtDate(r.answered_at)+'</p>':'<p class="empty">답변 대기 중입니다.</p>');
}
export function pollInput(raw:Record<string,string>,now:number){
 const title=(raw.title??'').trim(),options=(raw.options??'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean),level=Number(raw.min_level),days=Number(raw.days),reward=raw.reward_points??'0';
 if(!/^\d{1,4}$/.test(reward)||Number(reward)>1000)return null;
 if(!title||title.length>120||options.length<2||options.length>6||options.some(x=>x.length>100)||new Set(options).size!==options.length||!Number.isInteger(level)||level<1||level>9||!Number.isInteger(days)||days<1||days>365)return null;
 return {title,options:JSON.stringify(options),level,closes:now+days*86400,reward:Number(reward)};
}
export function pollChoices(p:Poll):string[]{try{const a=JSON.parse(p.options);return Array.isArray(a)&&a.length>=2&&a.length<=6&&a.every(x=>typeof x==='string'&&x.length<=100)?a:[];}catch{return [];}}
export const pollVoteSql="INSERT INTO poll_votes(poll_id,user_id,choice) VALUES(?,?,?) ON CONFLICT DO NOTHING RETURNING poll_id";
export function pollCounts(p:Poll){
 try{const a=JSON.parse(p.choice_counts);if(Array.isArray(a)&&a.length===6&&a.every(n=>Number.isSafeInteger(n)&&n>=0)&&a.reduce((s,n)=>s+n,0)===p.vote_count)return a.map((n,choice)=>({choice,n})) as {choice:number;n:number}[];}catch{}
 throw Error('Invalid poll totals');
}
export function pollDetail(p:Poll,counts:readonly {choice:number;n:number}[],choice:number|null,csrf:string,canVote:boolean){
 const options=pollChoices(p);
 const results=table(['항목','표','비율'],options.map((s,i)=>{const n=counts.find(x=>x.choice===i)?.n??0;return [e(s),e(n),(p.vote_count?Math.round(n/p.vote_count*1000)/10:0)+'%'];}));
 return '<p class="muted">총 '+e(p.vote_count)+'표 · 종료 '+fmtDate(p.closes_at)+(p.reward_points?' · 포인트 사용 시 일반 회원 '+e(p.reward_points)+' P 지급':'')+'</p>'+results+(choice!==null?'<p class="notice">참여 완료 · '+e(options[choice]??'')+'</p>':canVote?form('/polls/'+p.id+'/vote',csrf,radioOptions('선택','choice',options.map((s,i)=>[i,s]),0)+button('투표')):'<p class="muted">참여할 수 없거나 종료된 설문입니다.</p>');
}

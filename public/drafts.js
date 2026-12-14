/* Same-origin, account-scoped drafts. No browser-persistent private text. */
(() => {
 const tools=document.querySelector('[data-draft-tools]'),form=tools?.closest('form');
 if(!form)return;
 const field=name=>form.elements.namedItem(name),body=field('body'),fmt=field('body_format'),id=field('draft_id'),revision=field('draft_revision');
 if(!body||!fmt||!id||!revision)return;
 const status=tools.querySelector('[data-draft-status]'),picker=tools.querySelector('[data-draft-picker]'),select=tools.querySelector('[data-draft-select]');
 const url=tools.dataset.draftUrl,reply=tools.dataset.reply;
 const keys=['title','body','body_format','category','secret','pinned','extra_value_1','extra_value_2','extra_schema_1','extra_schema_2','compose_id','compose_files'];
 const editor=()=>window.tinymce?.get('cb-post-body');
 const capture=()=>{
  const ed=editor();
  if(ed&&ed.initialized){body.value=ed.getContent();fmt.value='html'}
  const entries=new FormData(form),out={};
  for(const key of keys){const v=entries.getAll(key).at(-1);if(typeof v==='string')out[key]=v}
  return out;
 };
 let last='',timer=null,pending=null,action=false,submitting=false,submitQueued=false,dirty=false,loadedEditor=null;
 const message=s=>{status.textContent=s};
 const cancelTimer=()=>{clearTimeout(timer);timer=null};
 const schedule=()=>{if(!submitting&&dirty&&!timer&&!action&&!pending)timer=setTimeout(()=>{timer=null;save(false)},30000)};
 const controls=Array.from(tools.querySelectorAll('button,select'));
 function busy(value){action=value;for(const el of controls)el.disabled=value;if(!value)schedule()}
 async function request(method,params){
  const data=new URLSearchParams({reply_to:reply,...params});
  const r=await fetch(method==='GET'?url+'?'+data:url,{method,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000),...(method==='POST'?{headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...Object.fromEntries(data),csrf:field('csrf').value})}:{})});
  if(!r.ok)throw Error(r.status===409?'임시글이 변경되었거나 저장 공간이 부족합니다. 다시 불러오거나 새 임시글로 저장하세요.':'임시글 요청에 실패했습니다. 로그인과 저장 공간을 확인하세요.');
  return r.json();
 }
 function change(){if(submitting)return;dirty=true;schedule()}
 async function save(manual){
  if(submitting||action)return;
  if(pending)return pending;
  const data=capture(),signature=JSON.stringify(data);
  if(!data.title?.trim()&&!data.body?.trim()){if(manual)message('제목 또는 내용을 입력하세요.');return}
  if(signature===last&&!manual){dirty=false;return}
  cancelTimer();
  pending=(async()=>{
   try{
    const r=await request('POST',{...data,op:'save',id:id.value,revision:revision.value});
    revision.value=String(r.revision);last=signature;dirty=JSON.stringify(capture())!==signature;
    message('임시 저장 완료 · '+new Date(r.updated_at*1000).toLocaleTimeString('ko-KR'));
   }catch(err){message(err.message);return false}
   return true;
  })();
  try{await pending}finally{pending=null;if(dirty&&!submitting&&JSON.stringify(capture())!==signature)schedule()}
 }
 async function list(){
  try{
   const r=await request('GET',{op:'list'});
   select.replaceChildren();
   for(const x of r.drafts){const o=document.createElement('option');o.value=x.id;o.dataset.revision=String(x.revision);o.textContent=(x.title||'제목 없음')+' · '+new Date(x.updated_at*1000).toLocaleString('ko-KR');select.append(o)}
   picker.hidden=!r.drafts.length;message(r.drafts.length?'불러올 임시글을 선택하세요.':'저장된 임시글이 없습니다.');
  }catch(err){message(err.message)}
 }
 async function restore(data){
  if(window.cbComposeFiles)await window.cbComposeFiles.restore(data.compose_id,data.compose_files);
  for(const key of keys){
   if(key==='body'||key==='body_format'||key.startsWith('extra_schema_')||key.startsWith('compose_'))continue;
   const v=data[key]??'';
   for(const el of form.querySelectorAll('[name="'+key+'"]')){
    if(el.type==='checkbox'||el.type==='radio')el.checked=el.value===v;
    else if(el.type!=='hidden')el.value=v;
   }
  }
  body.value=data.body||'';fmt.value=data.body_format||'text';
  const ed=editor();
  if(ed&&ed.initialized){
   const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
   ed.setContent(fmt.value==='html'?body.value:'<p>'+esc(body.value).replace(/\r\n|\r|\n/g,'<br>')+'</p>');
  }
 }
 tools.querySelector('[data-draft-save]').addEventListener('click',()=>save(true));
 tools.querySelector('[data-draft-list]').addEventListener('click',async()=>{
  if(pending||action||submitting)return;busy(true);
  try{await list()}finally{busy(false)}
 });
 tools.querySelector('[data-draft-load]').addEventListener('click',async()=>{
  if(!select.value||pending||action||submitting)return;
  if(dirty&&!confirm('현재 작성 중인 내용을 임시글로 바꾸시겠습니까?'))return;
  const requested=select.value,original=JSON.stringify(capture());busy(true);
  try{
   const r=await request('GET',{op:'load',id:requested});
   if(submitting)return;
   if(JSON.stringify(capture())!==original){message('불러오는 동안 작성 내용이 변경되어 기존 내용을 유지했습니다.');return}
   // A changed extra-field schema must not silently replace another field.
   for(const k of ['extra_schema_1','extra_schema_2'])if((r.payload[k]||'')!==(field(k)?.value||''))throw Error('게시판 추가 항목 설정이 바뀌어 이 임시글을 불러올 수 없습니다.');
   cancelTimer();await restore(r.payload);id.value=r.id;revision.value=String(r.revision);last=JSON.stringify(capture());dirty=false;picker.hidden=true;message('임시글을 불러왔습니다.');
  }catch(err){message(err.message)}finally{busy(false)}
 });
 tools.querySelector('[data-draft-delete]').addEventListener('click',async()=>{
  if(!select.value||pending||action||submitting)return;
  const requested=select.value,requestedRevision=select.selectedOptions[0].dataset.revision;
  if(!await (window.cbConfirmDelete?.('이 임시글을 삭제하시겠습니까?')??Promise.resolve(confirm('이 임시글을 삭제하시겠습니까?'))))return;
  if(pending||action||submitting||select.value!==requested||select.selectedOptions[0]?.dataset.revision!==requestedRevision)return;
  busy(true);
  try{
   await request('POST',{op:'delete',id:requested,revision:requestedRevision});
   if(id.value===requested){id.value=crypto.randomUUID().replaceAll('-','');revision.value='0';last='';cancelTimer()}
   await list();
  }catch(err){message(err.message)}finally{busy(false)}
 });
 tools.querySelector('[data-draft-new]').addEventListener('click',()=>{
  if(pending||action||submitting||!confirm('현재 내용을 새로운 임시글로 저장하시겠습니까?'))return;
  id.value=crypto.randomUUID().replaceAll('-','');revision.value='0';last='';save(true);
 });
 const fieldChange=event=>{if(keys.includes(event.target?.name))change()};
 form.addEventListener('input',fieldChange);form.addEventListener('change',fieldChange);
 // TinyMCE content changes occur inside an iframe rather than the form.
 let poll=setInterval(()=>{const ed=editor();if(ed&&ed!==loadedEditor&&ed.initialized){loadedEditor=ed;ed.on('input change undo redo',change)}},1000);
 form.addEventListener('cb-compose-submit-failed',()=>{submitting=false;dirty=true;poll=setInterval(()=>{const ed=editor();if(ed&&ed!==loadedEditor&&ed.initialized){loadedEditor=ed;ed.on('input change undo redo',change)}},1000);schedule()});
 form.addEventListener('submit',event=>{
  if(event.defaultPrevented)return;
  if(action){event.preventDefault();message('임시글 작업이 끝난 뒤 등록하세요.');return}
  if(pending){event.preventDefault();event.stopImmediatePropagation();if(!submitQueued){submitQueued=true;const p=pending;p.then(()=>{submitQueued=false;form.requestSubmit()})}return}
  cancelTimer();submitting=true;clearInterval(poll);
 });
})();

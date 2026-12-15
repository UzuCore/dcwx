/* Independent browser-local appearance preferences; no account data. */
(() => {
 const root=document.documentElement;
 const ui=root.dataset.ui;
 if(ui!=='admin'&&ui!=='public')return;
 const key='cloudboard.'+ui+'.appearance',defaultMode=ui==='admin'?'dark':'light';
 let toggle=null;
 const read=()=>{try{const value=localStorage.getItem(key);return value==='light'||value==='dark'?value:defaultMode}catch{return root.dataset.mode==='dark'?'dark':'light'}};
 const set=mode=>{
  const changed=root.dataset.mode!==mode;
  root.dataset.mode=mode;
  if(toggle){
   const light=mode==='light';
   toggle.setAttribute('aria-pressed',String(light));
   toggle.title=light?'다크 모드 전환':'라이트 모드 전환';
  }
  if(changed)document.dispatchEvent(new Event('cb-appearance-change'));
 };
 // Read before stylesheets and first paint.
 set(read());
 // A static first-frame poster (same 3D geometry and palette) is visible
 // from first paint, until the first successful identical WebGL frame.
 // The logo and background use one lazily loaded Three.js module.
 function brandRelay(){
  const art=document.querySelector('[data-brand-relay]'),image=art?.querySelector('.dcwx-brand'),control=document.querySelector('[data-brand-motion-toggle]');
  if(!art||!image||!control)return;
  const motion=matchMedia('(prefers-reduced-motion:reduce)'),pref='cloudboard.public.brand-motion',period=1000/24;
  const readPaused=()=>{try{return localStorage.getItem(pref)==='1'}catch{return false}};
  let paused=readPaused(),visible=false,alive=true,failed=false,pending=false,scene=null,generation=0,frame=0,lastTick=0,lastDraw=0,phase=0,modulePromise,svgPromise;
  const eligible=()=>alive&&!failed&&!paused&&!motion.matches&&visible&&!document.hidden;
  const stop=()=>{if(frame)cancelAnimationFrame(frame);frame=0;lastTick=0;lastDraw=0};
  function release(){
   generation++;stop();phase=0;delete art.dataset.brandState;
   if(scene){const old=scene;scene=null;old.canvas.removeEventListener('webglcontextlost',lost);old.canvas.remove();try{old.dispose()}catch{}}
  }
  function fail(){failed=true;release();control.hidden=true}
  function lost(event){event.preventDefault();fail()}
  function resize(){
   if(scene&&scene.resize(art.getBoundingClientRect().width*193/544,devicePixelRatio))scene.draw(phase/scene.periodMs);
  }
  function tick(t){
   frame=0;if(!scene||!eligible()){refresh();return}
   const dt=lastTick?Math.min(125,t-lastTick):0;lastTick=t;phase=(phase+dt)%scene.periodMs;
   if(!lastDraw||t-lastDraw>=period){
    lastDraw=lastDraw?t-(t-lastDraw)%period:t;
    try{scene.draw(phase/scene.periodMs)}catch{fail();return}
   }
   frame=requestAnimationFrame(tick);
  }
  const start=()=>{if(!frame&&scene&&eligible())frame=requestAnimationFrame(tick)};
  async function load(){
   if(pending||scene||!eligible())return;
   pending=true;const ticket=generation;
   try{
    // Rewritten at build time to the same immutable URL as crowd.js.
    const modulePath='/crowd-3d.js?v=9';
    modulePromise??=import(modulePath).catch(error=>modulePath.startsWith('/cb-static/')?import('/crowd-3d.js?v=9'):Promise.reject(error));
    svgPromise??=fetch(art.dataset.brandSource||image.src,{credentials:'same-origin',cache:'force-cache'}).then(async response=>{
     if(!response.ok||!response.headers.get('content-type')?.includes('image/svg+xml'))throw Error('Logo asset unavailable');
     const svg=await response.text();if(svg.length>16384)throw Error('Unexpected logo asset size');return svg;
    });
    const [module,svg]=await Promise.all([modulePromise,svgPromise]);
    if(ticket!==generation||!eligible())return;
    const created=await module.createRelayScene(svg,1);
    if(ticket!==generation||!eligible()){created.dispose();return}
    scene=created;
    const canvas=scene.canvas;canvas.className='dcwx-relay';canvas.setAttribute('aria-hidden','true');canvas.addEventListener('webglcontextlost',lost);
    resize();scene.draw(0);
    art.append(canvas);art.dataset.brandState='ready';start();
   }catch{if(ticket===generation)fail()}
   finally{pending=false;if(!scene&&eligible())refresh()}
  }
  function refresh(){
   control.hidden=failed||motion.matches;
   control.textContent=paused?'로고 움직임 켜기':'로고 움직임 끄기';control.setAttribute('aria-pressed',String(paused));
   if(!alive||failed||paused||motion.matches){release();return}
   if(!eligible()){stop();return}
   if(scene){try{resize();start()}catch{fail()}}else load();
  }
  control.addEventListener('click',()=>{paused=!paused;try{localStorage.setItem(pref,paused?'1':'0')}catch{}refresh()});
  function viewport(){const r=art.getBoundingClientRect();visible=r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;refresh()}
  if(typeof IntersectionObserver!=='undefined'){
   const observer=new IntersectionObserver(entries=>{visible=entries.at(-1)?.isIntersecting===true;refresh()});observer.observe(art);
  }else addEventListener('scroll',viewport,{passive:true});
  if(typeof ResizeObserver!=='undefined'){const observer=new ResizeObserver(()=>{if(eligible()&&scene)try{resize()}catch{fail()}});observer.observe(art)}
  addEventListener('resize',viewport,{passive:true});
  motion.addEventListener('change',refresh);
  document.addEventListener('visibilitychange',viewport);
  addEventListener('storage',event=>{if(event.key===pref||event.key===null){paused=readPaused();refresh()}});
  addEventListener('pagehide',()=>{alive=false;release()});
  addEventListener('pageshow',event=>{if(event.persisted){alive=true;viewport()}});
  // Let the static logo and primary content paint before any GPU work.
  requestAnimationFrame(()=>requestAnimationFrame(viewport));
 }
 document.addEventListener('DOMContentLoaded',()=>{
  toggle=document.getElementById('cb-appearance');
  if(!toggle)return;
  toggle.addEventListener('click',()=>{
   const mode=root.dataset.mode==='light'?'dark':'light';
   try{localStorage.setItem(key,mode)}catch{}
   set(mode);
  });
  set(root.dataset.mode);
  toggle.hidden=false;
  brandRelay();
  // Decorative animation must not compete with the page on small screens
  // or when reduced motion is requested. Load once when it becomes eligible.
  const crowd=document.querySelector('.public-crowd[data-crowd-src]');
  if(crowd){
   const eligible=matchMedia('(min-width:1360px) and (prefers-reduced-motion:no-preference)');
   const load=()=>{
    if(!eligible.matches||document.hidden)return;
    eligible.removeEventListener('change',load);
    document.removeEventListener('visibilitychange',load);
    const script=document.createElement('script');
    script.src=crowd.dataset.crowdSrc;
    script.async=true;
    // An open mobile page can become wide after a new deployment removed
    // its old hash. The stable alias always points to the current controller.
    if(script.getAttribute('src').startsWith('/cb-static/'))script.addEventListener('error',()=>{
     const fallback=document.createElement('script');fallback.src='/crowd.js?v=15';fallback.async=true;document.head.append(fallback);
    },{once:true});
    document.head.append(script);
   };
   eligible.addEventListener('change',load);
   document.addEventListener('visibilitychange',load);
   load();
  }
 });
 addEventListener('storage',event=>{if(event.key===key||event.key===null)set(read())});
 addEventListener('pageshow',event=>{if(event.persisted)set(read())});
 // Only header disclosures, never FAQ, editor, or admin sidebar details.
 const openMenus=()=>document.querySelectorAll('header :is(.account-menu,.menu-branch)[open]');
 document.addEventListener('click',event=>{
  for(const menu of openMenus())if(!menu.contains(event.target))menu.open=false;
 },true);
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented)return;
  const menus=[...openMenus()];
  if(!menus.length)return;
  const active=menus.find(menu=>menu.contains(document.activeElement))||menus.at(-1);
  for(const menu of menus)menu.open=false;
  active.querySelector('summary')?.focus();
  event.preventDefault();
 },true);
 addEventListener('pagehide',()=>{for(const menu of openMenus())menu.open=false});
 // A single native modal for destructive browser actions. Keep CSRF,
 // permission checks and the original submitter/validation on the server.
 let confirmPending=false;
 const confirmDelete=(message='선택한 항목을 삭제하시겠습니까?',label='삭제')=>{
  if(confirmPending)return Promise.resolve(false);
  if(!document.body||typeof HTMLDialogElement==='undefined'||!('showModal' in HTMLDialogElement.prototype))return Promise.resolve(window.confirm(message));
  for(const menu of openMenus())menu.open=false;
  confirmPending=true;
  return new Promise(resolve=>{
   const dialog=document.createElement('dialog');
   dialog.className='delete-confirm';
   dialog.setAttribute('aria-labelledby','cb-delete-title');
   dialog.setAttribute('aria-describedby','cb-delete-message');
   const title=document.createElement('h2'),body=document.createElement('p'),actions=document.createElement('form'),cancel=document.createElement('button'),accept=document.createElement('button');
   title.id='cb-delete-title';title.textContent=label==='탈퇴'?'회원 탈퇴 확인':'삭제 확인';
   body.id='cb-delete-message';body.textContent=message;
   actions.method='dialog';actions.className='delete-confirm-actions';
   cancel.type='submit';cancel.value='cancel';cancel.className='btn secondary';cancel.textContent='취소';cancel.autofocus=true;
   accept.type='submit';accept.value='delete';accept.className='btn delete-confirm-accept';accept.textContent=label;
   actions.append(cancel,accept);dialog.append(title,body,actions);
   const previous=document.activeElement;
   dialog.addEventListener('close',()=>{
    const accepted=dialog.returnValue==='delete';
    dialog.remove();confirmPending=false;
    if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});
    resolve(accepted);
   },{once:true});
   document.body.append(dialog);
   try{dialog.showModal();cancel.focus({preventScroll:true});}catch{dialog.remove();confirmPending=false;resolve(window.confirm(message))}
  });
 };
 window.cbConfirmDelete=confirmDelete;
 const approved=new WeakSet();
 function deletion(form,submitter){
  // Named fields (notably name="action" in bulk forms) can shadow native
  // HTMLFormElement properties; use the attributes rather than form.action.
  const method=(submitter?.getAttribute('formmethod')||form.getAttribute('method')||'get').toLowerCase();
  if(method!=='post')return null;
  let path;
  try{const url=new URL(submitter?.getAttribute('formaction')||form.getAttribute('action')||location.href,location.href);if(url.origin!==location.origin)return null;path=url.pathname;}catch{return null}
  if(path.endsWith('/bulk/preview'))return null; // existing selection review, not a deletion
  const val=name=>submitter?.name===name?submitter.value:form.elements.namedItem(name)?.value;
  const action=val('action'),op=val('op');
  if(path.endsWith('/withdraw'))return ['계정을 탈퇴하시겠습니까? 기존 안내와 확인 사항을 다시 확인하세요.','탈퇴'];
  if(path.endsWith('/bulk/apply')&&action==='trash')return ['선택한 게시글을 휴지통으로 이동하시겠습니까?','삭제'];
  if(/\/(?:delete|trash|remove|purge|clear|empty)$/.test(path)||['delete','trash','purge','remove'].includes(action)||['delete','remove'].includes(op))return ['선택한 항목을 삭제하시겠습니까?','삭제'];
  return null;
 }
 document.addEventListener('submit',event=>{
  const form=event.target;
  if(!(form instanceof HTMLFormElement)||event.defaultPrevented)return;
  if(approved.delete(form))return;
  const submitter=event.submitter,request=deletion(form,submitter);
  if(!request)return;
  event.preventDefault();event.stopImmediatePropagation();
  confirmDelete(...request).then(ok=>{
   if(!ok||!form.isConnected||(submitter&&!submitter.isConnected))return;
   approved.add(form);
   try{HTMLFormElement.prototype.requestSubmit.call(form,submitter||undefined);}finally{approved.delete(form)}
  });
 },true);
})();

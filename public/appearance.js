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
})();

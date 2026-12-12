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
})();

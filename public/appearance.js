/* Admin-only appearance preference, no network request or account data. */
(() => {
 const root=document.documentElement;
 if(root.dataset.ui!=='admin')return;
 const key='cloudboard.admin.appearance';
 let mode='dark';
 try{if(localStorage.getItem(key)==='light')mode='light';}catch{}
 root.dataset.mode=mode;
 document.addEventListener('DOMContentLoaded',()=>{
  const toggle=document.getElementById('cb-appearance');
  if(!toggle)return;
  const update=()=>{
   const light=root.dataset.mode==='light';
   toggle.setAttribute('aria-pressed',String(light));
   toggle.title=light?'다크 모드 전환':'라이트 모드 전환';
  };
  toggle.addEventListener('click',()=>{
   root.dataset.mode=root.dataset.mode==='light'?'dark':'light';
   try{localStorage.setItem(key,root.dataset.mode);}catch{}
   update();
  });
  update();
  toggle.hidden=false;
 });
})();

// Non-modal home notice, dismissed for the current tab and revision.
(()=>{const box=document.querySelector('dialog.site-popup');if(!box||typeof box.show!=='function')return;
 const key='cloudboard-popup:'+box.dataset.popupKey;
 try{if(sessionStorage.getItem(key)==='1')return;}catch{}
 box.addEventListener('close',()=>{try{sessionStorage.setItem(key,'1');}catch{}});
 box.show();
})();

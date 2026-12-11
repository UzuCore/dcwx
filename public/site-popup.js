// Up to three notices, one open at a time; each revision is dismissed in this tab.
(()=>{const boxes=[...document.querySelectorAll('dialog.site-popup')].slice(0,3);let i=0;
 const next=()=>{while(i<boxes.length){const box=boxes[i++];if(typeof box.show!=='function')continue;
 const key='cloudboard-popup:'+box.dataset.popupKey;
 try{if(sessionStorage.getItem(key)==='1')continue;}catch{}
 box.addEventListener('close',()=>{try{sessionStorage.setItem(key,'1');}catch{}next();},{once:true});
 box.show();break;
 }};
 next();
})();

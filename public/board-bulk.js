(()=>{for(const form of document.querySelectorAll('[data-bulk-select]')){
 const boxes=[...form.querySelectorAll('input[type=checkbox][name^="bulk_"]:not(:disabled)')],all=form.querySelector('[data-bulk-all]'),count=form.querySelector('[data-bulk-count]'),limit=Number(form.dataset.bulkLimit)||50;
 const update=()=>{const n=boxes.filter(b=>b.checked).length;count.textContent=n+' / '+boxes.length+'개 선택';all.checked=n===boxes.length&&n>0;all.indeterminate=n>0&&!all.checked;all.disabled=boxes.length===0;};
 all.addEventListener('change',()=>{boxes.forEach(b=>{b.checked=all.checked});update()});
 form.addEventListener('change',e=>{if(boxes.includes(e.target))update()});
 form.addEventListener('submit',e=>{const n=boxes.filter(b=>b.checked).length;if(!n||n>limit){e.preventDefault();count.textContent=n?'한 번에 최대 '+limit+'개까지 처리할 수 있습니다.':'게시글을 선택하세요.'}});
 update();
}})();

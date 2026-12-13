(()=>{for(const form of document.querySelectorAll('[data-bulk-select]')){
 const boxes=[...form.querySelectorAll('input[type=checkbox][name^="bulk_"]')],all=form.querySelector('[data-bulk-all]'),count=form.querySelector('[data-bulk-count]'),limit=Number(form.dataset.bulkLimit)||20;
 const update=()=>{const n=boxes.filter(b=>b.checked).length;count.textContent=n+'개 선택';all.checked=n===Math.min(boxes.length,limit)&&n>0;all.indeterminate=n>0&&!all.checked;};
 all.addEventListener('change',()=>{boxes.forEach((b,i)=>{b.checked=all.checked&&i<limit});update()});
 form.addEventListener('change',e=>{if(boxes.includes(e.target)){if(boxes.filter(b=>b.checked).length>limit)e.target.checked=false;update()}});
 form.addEventListener('submit',e=>{if(!boxes.some(b=>b.checked)){e.preventDefault();count.textContent='게시글을 선택하세요.'}});
 update();
}})();

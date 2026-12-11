import assert from 'node:assert/strict';
const base='http://127.0.0.1:8794';
async function get(path){const r=await fetch(base+path);return {status:r.status,body:await r.text()};}
const titles=html=>[...html.matchAll(/>(pagination-\d\d)<\/a>/g)].map(m=>m[1]);
const href=(html,label)=>html.match(new RegExp('href="([^"]+)">'+label+'<\\/a>'))?.[1]?.replaceAll('&amp;','&');
const first=await get('/board/free?category=QA');
const a=titles(first.body);
assert.equal(first.status,200);assert.equal(a.length,20);assert.deepEqual(a.slice(0,4),['pagination-03','pagination-02','pagination-01','pagination-25']);
const next=href(first.body,'다음');assert.ok(next?.includes('cursor=n.'));
const second=await get(next);const b=titles(second.body);assert.equal(b.length,5);assert.equal(new Set([...a,...b]).size,25);
const prev=href(second.body,'이전');assert.ok(prev?.includes('cursor=p.'));
assert.deepEqual(titles((await get(prev)).body),a);
assert.deepEqual(titles((await get('/board/free?category=QA&page=2')).body),b);
assert.equal((await get('/board/free?cursor=n.0.bad')).status,400);
console.log('Pagination: pinned ordering, next/previous seek, category, legacy numbered links, invalid cursor PASS');

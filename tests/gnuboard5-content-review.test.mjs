import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reviewContent,runContentReview} from '../scripts/gnuboard5-content-review.mjs';
import {sanitizeRich} from '../src/editor.ts';
const now=1800000000;
const date='2024-01-02 09:00:00';
const post=(id,extra={})=>({wr_id:id,wr_num:-id,wr_parent:id,wr_is_comment:0,wr_comment:0,wr_comment_reply:'',wr_reply:'',wr_option:'html1',wr_subject:'Title',wr_content:'<p>Safe</p>',mb_id:'writer',wr_datetime:date,wr_file:0,wr_link1:'',wr_link2:'',...extra});
const comment=(id,parent,reply,extra={})=>({...post(id),wr_parent:parent,wr_is_comment:1,wr_comment:1,wr_comment_reply:reply,wr_option:'',wr_content:'Comment',...extra});
const attachment=(id,slot,fields={})=>({source_board:'free',source_id:id,slot,status:'verified_local',sha256:'a'.repeat(64),bytes:42,...fields});
function input(rows=[post(1)],attachments=[],meta={}){
 const b={bo_table:'free',gr_id:'community',bo_count_write:rows.filter(r=>!r.wr_is_comment).length,bo_count_comment:rows.filter(r=>r.wr_is_comment).length,bo_list_level:1,bo_read_level:1,bo_write_level:2,bo_comment_level:2,bo_download_level:1,bo_upload_level:2,bo_read_point:0,bo_download_point:0,bo_write_point:5,bo_comment_point:1,bo_device:'both',bo_use_cert:'',bo_use_secret:1,bo_notice:'',...meta};
 return {format:'cloudboard-gnuboard5-content-review-input-v1',source:'g5-test',snapshot_sha256:'b'.repeat(64),timezone_offset_minutes:540,origins:['https://www.example.invalid'],boards:[{source_id:'free',target_slug:'patch',target_name:'Game patch',row:b}],groups:[{gr_id:'community',gr_use_access:0,gr_device:'both'}],writes:rows.map(row=>({source_board:'free',row})),attachments,member_ids:['writer']};
}
test('private review retains attachment obligations, source identifiers, exact deep comment graph and original policy',()=>{
 const raw=input([post(1,{wr_comment:3,wr_file:2,wr_option:'html1,secret'}),comment(2,1,''),comment(3,1,'A'),comment(4,1,'AA',{wr_option:'secret'})],[attachment(1,0),attachment(1,1,{status:'empty_slot',sha256:null,bytes:null})],{bo_notice:'1',bo_read_level:2});
 const before=JSON.stringify(raw),r=reviewContent(raw,now);
 assert.equal(JSON.stringify(raw),before);
 assert.equal(r.report.posts,1);assert.equal(r.report.comments,3);assert.equal(r.report.attachments,1);
 assert.equal(r.report.deep_replies,1);assert.equal(r.report.secret_posts,1);assert.equal(r.report.secret_comments,1);
 assert.deepEqual(r.boards[0].notice_order,['free-1']);assert.equal(r.boards[0].target_slug,'patch');
 assert.equal(r.boards[0].source_policy.bo_read_level,2);assert.equal(r.boards[0].visibility,'restricted');
 assert.deepEqual(r.comments.map(c=>[c.source_id,c.parent_id,c.depth]),[['free-2',null,0],['free-3','free-2',1],['free-4','free-3',2]]);
 assert.equal(r.posts[0].attachment_count,1);assert.equal(r.attachments[0].target_attachment_id,null);
 assert.ok(r.posts[0].flags.includes('attachment_mapping_required'));assert.ok(!r.posts[0].flags.includes('file_count_mismatch'));
 assert.equal(r.posts[0].target_user_id,null);assert.equal(r.posts[0].target_post_id,null);
 assert.equal(r.policy.preview_is_not_publishable,true);
});
test('HTML review uses sanitized preview and records losses, never loads or renders image source URLs',()=>{
 const body='<h1 class="old">Header</h1><p style="color:red">Text <b>bold</b><img src="https://www.example.invalid/data/editor/2301/a%20b.png" alt="photo"><img src="https://outside.invalid/secret?token=1"><img src="/data/editor/2301/local.gif"><img src="/data/editor/2301/%2e%2e%2foutside"><script>hidden()</script><a href="javascript:bad()">bad</a><a href="https://example.invalid/page">ok</a><span onclick="bad()">text</span></p>';
 const r=reviewContent(input([post(1,{wr_content:body})]),now),p=r.posts[0];
 assert.equal(r.report.local_image_references,2);assert.equal(r.report.unresolved_image_references,2);
 assert.deepEqual(r.images.map(i=>i.path),['2301/a b.png',null,'2301/local.gif',null]);
 assert.equal(p.source_body_sha256,createHash('sha256').update(body).digest('hex'));
 assert.ok(p.flags.includes('presentation_review'));assert.ok(p.flags.includes('unsupported_markup'));assert.ok(p.flags.includes('unsupported_attribute'));assert.ok(p.flags.includes('unsupported_link'));
 assert.ok(p.preview_html.includes('<h2>Header</h2>'));assert.ok(p.preview_html.includes('<strong>bold</strong>'));assert.ok(p.preview_html.includes('[Image 1 pending review]'));
 assert.ok(!/outside\.invalid|token=1|javascript:|onclick=|<img|<script|style=|hidden\(\)/.test(p.preview_html));
 assert.deepEqual(sanitizeRich(p.preview_html),{html:p.preview_html,text:p.preview_text});
 assert.ok(!JSON.stringify(r).includes('token=1'));
});
test('image classification rejects lookalike origins, credentials, traversal and query URLs',()=>{
 const values=['https://www.example.invalid.evil/data/editor/a/f.png','https://user@www.example.invalid/data/editor/a/f.png','https://www.example.invalid/data/editor/a/f.png?q=1','/data/editor/a/%2Fetc','/data/editor/../f.png','/data/editor/a/a%5cb.png','//www.example.invalid/data/editor/a/f.png'];
 const r=reviewContent(input([post(1,{wr_content:values.map(v=>'<img src="'+v+'">').join('')})]),now);
 assert.equal(r.report.local_image_references,0);assert.equal(r.report.unresolved_image_references,values.length);
 assert.ok(r.images.every(i=>i.path===null));
});
test('invalid counts, provenance, references and policy refuse rather than create a misleading plan',()=>{
 for(const edit of [r=>r.boards[0].row.bo_count_write++,r=>r.writes.push(r.writes[0]),r=>r.writes[0].row.mb_id='unknown',r=>r.writes[0].row.wr_parent=2,r=>r.boards[0].row.bo_notice='999',r=>r.boards[0].row.bo_read_level=-1,r=>r.groups[0].gr_use_access=3,r=>r.attachments.push(attachment(999,0)),r=>r.writes[0].source_board='roms']){
  const r=input();edit(r);assert.throws(()=>reviewContent(r,now));
 }
 const r=reviewContent(input([post(1,{wr_comment:1}),comment(2,1,'AA')]),now);
 assert.equal(r.comments[0].parent_id,null);assert.ok(r.comments[0].flags.includes('missing_comment_parent'));assert.ok(r.posts[0].flags.includes('comment_thread_review'));
});
test('oversized comment or unsupported HTML is explicit and never published; CLI does not overwrite',()=>{
 const raw=input([post(1,{wr_comment:1,wr_content:'<img src="data:image/png;base64,abc">'}),comment(2,1,'',{wr_content:'a'.repeat(4001)})]);
 const r=reviewContent(raw,now);assert.equal(r.comments[0].body,null);assert.ok(r.comments[0].flags.includes('comment_body_review'));
 const dir=mkdtempSync(join(tmpdir(),'g5-content-review-'));
 try{
  const inp=join(dir,'input.json'),out=join(dir,'output.json'),text=JSON.stringify(raw);
  writeFileSync(inp,text);assert.equal(runContentReview({input:inp}).posts,1);assert.ok(!existsSync(out));
  assert.equal(runContentReview({input:inp,output:out}).posts,1);const saved=readFileSync(out,'utf8');
  assert.throws(()=>runContentReview({input:inp,output:out}),/EEXIST/);assert.equal(readFileSync(out,'utf8'),saved);assert.equal(readFileSync(inp,'utf8'),text);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

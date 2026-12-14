import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {sanitizeRich,renderBody,editorField,editorEnabled,MAX_RICH_LENGTH,MAX_TEXT_LENGTH,EDITOR_VERSION} from '../src/editor.ts';
import {privateEditorAsset} from '../src/editor-assets.ts';
test('personal editor requires administrator access and only known static assets',()=>{
 const env={EDITOR_GPL:'1',EDITOR_PRIVATE:'1'};
 assert.equal(editorEnabled(env),false);assert.equal(editorEnabled(env,true),true);assert.equal(editorEnabled({...env,EDITOR_GPL:'0'},true),false);
 assert.equal(privateEditorAsset('/vendor/tinymce-8.11.1/tinymce.min.js'),true);assert.equal(privateEditorAsset('/vendor/tinymce-8.11.1/SOURCE.txt'),true);
 for(const path of ['/vendor/tinymce-8.11.1/../secret','/vendor/tinymce-8.11.1/%74inymce.min.js','/vendor/tinymce-8.11.1/_worker.js','/vendor/other/tinymce.min.js'])assert.equal(privateEditorAsset(path),false);
});
test('editor version pinned, optional local mode and legacy textarea fallback',()=>{
 assert.equal(EDITOR_VERSION,'8.11.1');assert.equal(editorEnabled({}),false);assert.equal(editorEnabled({EDITOR_GPL:'1'}),true);
 const plain=editorField({body:'<script>old text</script>'},false);
 assert.ok(plain.includes('&lt;script&gt;old text&lt;/script&gt;'));assert.ok(plain.includes('value="text"'));assert.ok(!plain.includes('tinymce.min.js'));
 const rich=editorField({body:'hello',body_html:'<p><strong>hello</strong></p>'},true);
 assert.ok(rich.includes('value="html"'));assert.ok(rich.includes('&lt;strong&gt;hello&lt;/strong&gt;'));assert.ok(rich.includes('/vendor/tinymce-8.11.1/tinymce.min.js'));
 const hiddenLabel=editorField({body:'hello'},true,undefined,false);
 assert.ok(hiddenLabel.includes('<label><textarea name="body" id="cb-post-body" aria-label="내용"'));
 assert.ok(!hiddenLabel.includes('<label>내용'));assert.ok(plain.includes('<label>내용'));
});
test('formats, links and table spans survive server allowlist',()=>{
 const input='<h2>제목</h2><p><b>굵게</b> <i>기울임</i><u>밑줄</u><s>취소</s> <a href="https://example.invalid/a?x=1&amp;y=2" target="_blank">링크</a></p><ul><li>항목</li></ul><table><tbody><tr><td colspan="2" style="color:red">셀</td></tr></tbody></table>';
 const r=sanitizeRich(input)!;assert.ok(r);
 assert.ok(r.html.includes('<strong>굵게</strong>'));assert.ok(r.html.includes('<em>기울임</em>'));assert.ok(r.html.includes('<u>밑줄</u>'));
 assert.ok(r.html.includes('href="https://example.invalid/a?x=1&amp;y=2" rel="nofollow ugc noopener noreferrer"'));
 assert.ok(r.html.includes('<td colspan="2">셀</td>'));assert.ok(!r.html.includes('style='));
 assert.ok(r.text.includes('제목'));assert.ok(r.text.includes('항목'));assert.ok(!r.text.includes('<strong>'));assert.deepEqual(sanitizeRich(r.html),r);
});
test('active content, namespace escapes and dangerous URLs are removed',()=>{
 const raw='<p id="x" onclick="alert(1)" style="background:url(x)">safe<a href="jav&#x61;script:alert(1)">bad</a><a href="java&#10;script:alert(1)">bad2</a><a href="//example.invalid/x">remote</a><a href="data:text/html,x">data</a><a href="/\\evil.invalid">slash</a><a href="https://user:pass@example.invalid/">userinfo</a></p><iframe src="data:text/html,x"></iframe><img src=x onerror=alert(1)><svg><foreignObject><p onload=x>svg</p></foreignObject></svg><math><mtext><table><mglyph><style><!--</style><img title="--><img src=x onerror=x>"></math><script>activeScript()</script><style>.x{}</style>';
 const r=sanitizeRich(raw)!;
 assert.ok(r.text.includes('safe'));assert.ok(!r.html.includes('href='));for(const bad of ['onclick=','onload=','onerror=','<svg','<math','<img','<script','<iframe','<style','id=','style=','activeScript'])assert.ok(!r.html.includes(bad),bad);
 assert.deepEqual(sanitizeRich(r.html),r);
});
test('legacy font overrides are removed outside tables while permitted cell styling and structure remain',()=>{
 const raw='<div class="legacy-size-18 legacy-color-red legacy-bg-black legacy-font-sans legacy-align-center"><strong>제목</strong><span class="legacy-underline">밑줄</span><table><tbody><tr><td colspan="2" class="legacy-color-white legacy-bg-black"><span class="legacy-size-14">셀</span></td></tr></tbody></table></div>';
 const scope={postId:1,ids:new Set<number>(),legacy:true};
 const result=sanitizeRich(raw,scope)!;
 assert.equal(result.html,'<div class="legacy-align-center"><strong>제목</strong><span class="legacy-underline">밑줄</span><table><tbody><tr><td class="legacy-color-white legacy-bg-black" colspan="2"><span class="legacy-size-14">셀</span></td></tr></tbody></table></div>');
 assert.equal(renderBody({body:result.text,body_html:raw},scope),result.html);
 assert.deepEqual(sanitizeRich(result.html,scope),result);
});
test('bounded HTML parser and blank or unsupported body rejection',()=>{
 assert.equal(sanitizeRich('<p>&nbsp; </p>'),null);assert.equal(sanitizeRich('<img src=x>'),null);
 assert.equal(sanitizeRich('a'.repeat(MAX_RICH_LENGTH+1)),null);assert.equal(sanitizeRich('a'.repeat(MAX_TEXT_LENGTH+1)),null);
 assert.equal(sanitizeRich('<div>'.repeat(60)+'a'+'</div>'.repeat(60)),null);
 assert.equal(sanitizeRich('<b>x</b>'.repeat(2200)),null);
 assert.equal(renderBody({body:'<script>x</script>',body_html:null}),'&lt;script&gt;x&lt;/script&gt;');
 assert.equal(renderBody({body:'legacy',body_html:'<script>bad</script>'}),'legacy');
});
test('additive migration preserves legacy bodies and preserves rich copy provenance',()=>{
 const sql=new DatabaseSync(':memory:');
 for(const f of ['0001_core.sql','0002_operations.sql','0003_attachments.sql','0004_community.sql','0005_points_moderation.sql','0006_communications.sql','0007_identity.sql'])sql.exec(readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));
 sql.exec("INSERT INTO users(id,username,email,display_name,password_hash,role,level) VALUES(1,'qa1','qa1@example.invalid','QA','fixture','member',2),(2,'qa2','qa2@example.invalid','Admin','fixture','admin',10);INSERT INTO posts(id,board_id,author_id,title,body) VALUES(1,2,1,'old','<script>literal</script>')");
 sql.exec(readFileSync(new URL('../migrations/0008_rich_editor.sql',import.meta.url),'utf8'));
 assert.equal(sql.prepare('SELECT body_html FROM posts WHERE id=1').get()!.body_html,null);
 assert.equal(sql.prepare('SELECT body FROM posts WHERE id=1').get()!.body,'<script>literal</script>');
 sql.exec("INSERT INTO posts(id,board_id,author_id,title,body,body_html) VALUES(2,2,1,'rich','formatted','<p><strong>formatted</strong></p>')");
 assert.throws(()=>sql.exec("INSERT INTO posts(board_id,author_id,title,body,copied_from,copy_request) SELECT 2,2,title,body,id,'bad-copy' FROM posts WHERE id=2"),/post_copy_policy/);
 sql.exec("INSERT INTO posts(board_id,author_id,title,body,body_html,copied_from,copy_request) SELECT 2,2,title,body,body_html,id,'good-copy' FROM posts WHERE id=2");
 assert.equal(sql.prepare('SELECT body_html FROM posts WHERE copied_from=2').get()!.body_html,'<p><strong>formatted</strong></p>');
 sql.exec("UPDATE posts SET body='legacy edit' WHERE id=2");assert.equal(sql.prepare('SELECT body_html FROM posts WHERE id=2').get()!.body_html,null);
 sql.close();
});

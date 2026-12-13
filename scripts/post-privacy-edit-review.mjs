// Exercise the real editor and privacy transitions on an isolated production
// snapshot only. Never publish a live post or print source content/credentials.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {restoreTrustedDump,verifyDatabase} from './backup-verify.mjs';
import {liveArchiveSourceSql,liveArchivePresentationSql} from '../src/legacy-archive.ts';
import {latestCommentsSql} from '../src/activity-extras.ts';
const temp=mkdtempSync(join(tmpdir(),'cb-privacy-editor-'));let db,checks=0;
const check=(name,ok)=>{assert.ok(ok,name);checks++;console.log('PASS '+name)};
try{
 const file=join(temp,'review.sql');
 const cli=resolve('node_modules/wrangler/bin/wrangler.js');
 const r=spawnSync(process.execPath,[cli,'d1','export','cloudboard-db','--remote','--config','wrangler.preview.jsonc','--output',file,'--skip-confirmation'],{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:4*1024*1024});
 if(r.status!==0||r.error)throw Error('Remote snapshot failed');
 ({db}=restoreTrustedDump(file));
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='legacy_service_post_privacy'").get())db.exec(readFileSync(new URL('../migrations/0060_post_privacy_edit.sql',import.meta.url),'utf8'));
 db.exec("PRAGMA foreign_keys=ON; UPDATE settings SET value='0' WHERE key IN('visit_stats_enabled','post_views_enabled','download_counts_enabled'); DELETE FROM rate_limits");
 verifyDatabase(db);
 const require=createRequire(import.meta.url),wr=createRequire(require.resolve('wrangler/package.json'));
 const bundle=await wr('esbuild').build({entryPoints:['src/index.ts'],bundle:true,format:'esm',platform:'neutral',write:false});
 const worker=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
 function prepared(sql,args=[]){const run=()=>db.prepare(sql).all(...args);return {sql,args,bind(...a){return prepared(sql,a)},async all(){return {results:run(),success:true}},async first(){return run()[0]??null},async run(){return {results:run(),success:true,meta:{changes:0}}}}}
 const DB={prepare:prepared,async batch(stmts){return stmts.map(s=>({results:db.prepare(s.sql).all(...s.args),success:true,meta:{changes:0}}))}};
 const csrf='b'.repeat(64),guest='cb_csrf='+csrf;
 const session=id=>{const t=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,unixepoch()+3600)').run(createHash('sha256').update(t).digest('hex'),id);return guest+'; cb_session='+t};
 const FILES={};
 const request=async(path,cookie=guest,fields)=>{
  const r=await worker.fetch(new Request('https://fixture.invalid'+path,{method:fields?'POST':'GET',headers:{Cookie:cookie,Origin:'https://fixture.invalid','Sec-Purpose':'prefetch',...(fields?{'Content-Type':'application/x-www-form-urlencoded'}:{})},...(fields?{body:new URLSearchParams({...fields,csrf})}:{})}),{DB,FILES},{waitUntil(){}});
  return {status:r.status,body:await r.text(),location:r.headers.get('location')};
 };
 const decode=s=>s.replace(/&(amp|lt|gt|quot|#39|#x27|#34);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'",'#x27':"'",'#34':'"'}[k]));
 const formFields=(html,p,secret)=>{
  const body=html.match(/<textarea name="body"[^>]*>([\s\S]*?)<\/textarea>/)?.[1],format=html.match(/name="body_format"[^>]*value="([^"]+)"/)?.[1];
  assert.ok(body!==undefined&&format,'Edit body missing');
  return {title:p.title,category:p.category,body:decode(body),body_format:format,secret:String(secret),privacy_previous:String(p.secret),pinned:String(p.pinned)};
 };
 const admin=db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 AND withdrawn_at IS NULL ORDER BY id LIMIT 1").get().id;
 const adminCookie=session(admin),other=db.prepare("INSERT INTO users(username,email,display_name,password_hash,role,level,email_verified_at) VALUES('qa_privacy_other','qa_privacy_other@invalid.test','QA Other','!fixture','member',2,unixepoch()) RETURNING id").get().id,otherCookie=session(other);
 const post=id=>db.prepare('SELECT * FROM posts WHERE id=?').get(id);
 const comments=id=>db.prepare('SELECT * FROM comments WHERE post_id=? ORDER BY id').all(id);
 const originals=db.prepare("SELECT p.id FROM posts p JOIN legacy_live_post_returns r ON r.post_id=p.id WHERE p.board_id=3 AND p.secret=1 AND p.deleted=0 ORDER BY p.id LIMIT 100").all();
 assert.ok(originals.length>0);
 const historicalDigest=()=>createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM legacy_complete_records ORDER BY source,kind,external_id').all())).update(JSON.stringify(db.prepare('SELECT * FROM legacy_complete_media ORDER BY id').all())).digest('hex');
 const evidence=historicalDigest();
 const media=(slug,id)=>db.prepare(liveArchivePresentationSql).all(admin,1,10,slug,id);
 const source=(slug,id)=>db.prepare(liveArchiveSourceSql).get(admin,1,10,slug,id);
 for(const {id} of originals){
  const p=post(id),path='/board/patch/post/'+id,edit=path+'/edit',oldComments=comments(id),oldMedia=media('patch',id),oldSource=source('patch',id);
  let form=await request(edit,adminCookie);
  check('historical admin edit shows selected private and public options',form.status===200&&form.body.includes('name="privacy_previous" value="1"')&&form.body.includes('name="secret" value="1" checked')&&form.body.includes('name="secret" value="0"'));
  check('unrelated member cannot edit private post',(await request(edit,otherCookie)).status===403);
  const fields=formFields(form.body,p,0);
  check('stale privacy edit rejected',(await request(edit,adminCookie,{...fields,privacy_previous:'0'})).status===409);
  const result=await request(edit,adminCookie,fields);
  check('historical form can clear private flag',result.status===303&&post(id).secret===0);
  const after=post(id);check('original post fields and body unchanged',['title','body','body_html','author_id','created_at','board_id','pinned'].every(k=>p[k]===after[k]));
  check('historical source and original media unchanged',JSON.stringify(source('patch',id))===JSON.stringify(oldSource)&&JSON.stringify(media('patch',id))===JSON.stringify(oldMedia));
  check('previously private discussion stays private',JSON.stringify(comments(id))===JSON.stringify(oldComments.map(c=>({...c,secret:1}))));
  check('guest can read opened post',(await request(path)).status===200);
  check('guest has no access to previously private comment bodies',!db.prepare("SELECT 1 FROM comments WHERE post_id=? AND secret=0").get(id)&&!db.prepare(latestCommentsSql).all(999999999,0,0).some(c=>c.post_id===id));
  check('unrelated member cannot change opened post',(await request(edit,otherCookie,fields)).status===403);
  assert.equal(db.prepare('SELECT secret FROM legacy_service_post_privacy WHERE post_id=?').get(id).secret,0);
  verifyDatabase(db);
  form=await request(edit,adminCookie);
  check('historical form can restore private flag',(await request(edit,adminCookie,formFields(form.body,after,1))).status===303&&post(id).secret===1);
  check('relocked post cannot be opened by guest',(await request(path)).status===404);
  verifyDatabase(db);
 }
 check('immutable historical evidence unchanged',historicalDigest()===evidence);
 const fresh=await request('/board/free/write',otherCookie,{title:'QA privacy fixture',body:'Fixture text',secret:'1'});
 check('ordinary member can create secret post',fresh.status===303);
 const id=Number(fresh.location.split('/').at(-1)),path=fresh.location,edit=path+'/edit',p=post(id);
 db.prepare('INSERT INTO comments(post_id,author_id,body) VALUES(?,?,?)').run(id,admin,'QA formerly private comment');
 const form=await request(edit,otherCookie);
 check('ordinary author can edit privacy',form.status===200&&form.body.includes('name="secret" value="1" checked'));
 check('ordinary author can open post without exposing prior comments',(await request(edit,otherCookie,formFields(form.body,p,0))).status===303&&post(id).secret===0&&comments(id).every(c=>c.secret===1));
 check('ordinary guest view excludes previous private comment',!(await request(path)).body.includes('QA formerly private comment'));
 console.log(JSON.stringify({historicalPosts:originals.length,checks,liveWrites:0}));
}finally{db?.close();rmSync(temp,{recursive:true,force:true});}

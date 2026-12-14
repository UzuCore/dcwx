// Read-only audit of all current post bodies and sealed source post bodies.
// Do not emit or write the retrieved content. The summary has counts and
// aggregate fingerprints only. No R2 reads and no database writes.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {parseFragment} from 'parse5';
import {isLegacyTypographyClass} from '../src/post-typography.ts';
assert.ok(process.argv.includes('--remote-read-only'),'Explicit read-only remote mode required');
function query(sql){
 const r=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','cloudboard-db','--config','wrangler.preview.jsonc','--remote','--command',sql,'--json'],{encoding:'utf8',timeout:30000,maxBuffer:12*1024*1024,windowsHide:true});
 if(r.status!==0)throw Error('Read-only D1 audit query failed');
 const x=JSON.parse(r.stdout);assert.ok(x[0]?.success);return x[0].results;
}
const textProperties=/^(?:font(?:-[a-z-]+)?|color|background-color|text-shadow|letter-spacing|word-spacing|line-height|text-transform)$/i;
function inspect(html){
 const result={outside:0,inside:0,styleElements:0,tables:0};
 function walk(n,inTable=false){
  const t=inTable||n.tagName==='table';if(n.tagName==='table')result.tables++;
  if(n.tagName==='style')result.styleElements++;
  if(n.tagName&&n.tagName!=='style'){
   const a=n.attrs||[];
   const type=a.some(x=>x.name==='style'&&x.value.split(';').some(v=>textProperties.test(v.slice(0,v.indexOf(':')).trim()))||x.name==='class'&&x.value.split(/\s+/).some(isLegacyTypographyClass))||n.tagName==='font';
   if(type)result[t?'inside':'outside']++;
  }
  for(const c of n.childNodes||[])walk(c,t);
 }
 walk(parseFragment(html,{scriptingEnabled:true}));return result;
}
const counts=query("SELECT (SELECT count(*) FROM posts) AS posts,(SELECT count(*) FROM legacy_complete_records WHERE kind='post') AS originals")[0];
function audit(table,count,sql,fields,htmlField,hasHtml){
 const digest=createHash('sha256');
 const stats={rows:0,htmlRows:0,rowsWithOutsideTextStyles:0,rowsWithInsideTextStyles:0,rowsWithStyleElements:0,rowsWithTables:0,tables:0};
 let after=0;
 for(let page=0;page<Math.ceil(count/20)+1;page++){
  const rows=query(sql(after));if(!rows.length)break;
  for(const row of rows){
   assert.ok(Number.isSafeInteger(row.id)&&row.id>after);after=row.id;stats.rows++;
   digest.update(JSON.stringify(fields.map(f=>row[f]))+'\n');
   if(!hasHtml(row))continue;stats.htmlRows++;
   const v=inspect(row[htmlField]||'');
   if(v.outside)stats.rowsWithOutsideTextStyles++;
   if(v.inside)stats.rowsWithInsideTextStyles++;
   if(v.styleElements)stats.rowsWithStyleElements++;
   if(v.tables)stats.rowsWithTables++;
   stats.tables+=v.tables;
  }
  if(rows.length<20)break;
 }
 assert.equal(stats.rows,count,'Post count changed during '+table+' audit');
 return {...stats,fingerprint:digest.digest('hex')};
}
const current=audit('posts',counts.posts,n=>'SELECT id,body,body_html FROM posts WHERE id>'+n+' ORDER BY id LIMIT 20',['id','body','body_html'],'body_html',r=>!!r.body_html);
const original=audit('sealed originals',counts.originals,n=>"SELECT target_id AS id,source_body,source_body_sha256,json_extract(metadata_json,'$.source_format') AS source_format FROM legacy_complete_records WHERE kind='post' AND target_id>"+n+' ORDER BY target_id LIMIT 20',['id','source_body','source_body_sha256','source_format'],'source_body',r=>['html1','html2'].includes(r.source_format));
console.log(JSON.stringify({current,original}));

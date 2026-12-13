// One-time offline maintenance for the released DCWX gallery. Dry run
// checks the source and produces a bounded thumbnail without changing D1/R2.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,statSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {inspectRaster} from '../src/images.ts';
import {decodeThumbnail} from '../src/thumbnails.ts';
const apply=process.argv.includes('--apply'),recrop=process.argv.includes('--recrop'),upgrade=recrop||process.argv.includes('--upgrade'),cfg='wrangler.preview.jsonc';
if(process.argv.slice(2).some(v=>!['--apply','--upgrade','--recrop'].includes(v)))throw Error('Usage: node --experimental-strip-types scripts/finish-gallery-setup.mjs [--upgrade|--recrop] [--apply]');
const cli=resolve('node_modules/wrangler/bin/wrangler.js');
const run=(exe,args)=>{const p=spawnSync(exe,args,{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:8*1024*1024});if(p.status!==0||p.error)throw Error('Maintenance subprocess failed: '+(p.error?.code||p.status));return p.stdout};
const d1=['d1','execute','cloudboard-db','--remote','--config',cfg];
const query=sql=>{const r=JSON.parse(run(process.execPath,[cli,...d1,'--command',sql,'--json']));if(!Array.isArray(r)||r.some(x=>!x.success))throw Error('Database query failed');return r.flatMap(x=>x.results||[])};
const [b]=query("SELECT b.*,g.name group_name,g.members_only FROM boards b JOIN board_groups g ON g.id=b.group_id JOIN legacy_service_board_policies p ON p.board_id=b.id JOIN legacy_live_releases r ON r.source=p.source JOIN legacy_import_batches x ON x.source=r.source AND x.group_id=b.group_id WHERE b.slug='photo' AND p.source='dcwx-org-selected'");
if(!b||b.enabled!==1||b.members_only!==0||b.list_level!==0||b.read_level!==0||b.read_cost!==0||b.download_cost!==0||b.download_level!==2||!['list','gallery'].includes(b.skin)||(upgrade&&(b.skin!=='gallery'||b.gallery_preview!==1)))throw Error('Unexpected gallery or permissions');
const rows=query("SELECT a.id,a.post_id,a.object_key,a.bytes,a.image_mime,t.data_base64 old_thumbnail FROM attachments a JOIN posts p ON p.id=a.post_id LEFT JOIN attachment_thumbnails t ON t.attachment_id=a.id WHERE p.board_id="+b.id+" AND p.deleted=0 AND p.secret=0 AND a.state='active' AND a.image_mime IN('image/png','image/jpeg','image/webp') AND a.bytes BETWEEN 24 AND 5000000 AND "+(upgrade?"t.attachment_id IS NOT NULL":"t.attachment_id IS NULL")+" ORDER BY a.id LIMIT 51");
if(rows.length>50)throw Error('Too many source images; review first');
const temp=mkdtempSync(join(tmpdir(),'cb-gallery-setup-')),thumbs=[];
try{
 const py="import base64,io,sys,warnings\nfrom PIL import Image,ImageOps\nImage.MAX_IMAGE_PIXELS=16777216\nwarnings.simplefilter('error',Image.DecompressionBombWarning)\nwith Image.open(sys.argv[1]) as source:\n if source.format not in ('PNG','JPEG','WEBP') or max(source.size)>4096: raise ValueError('unsupported source')\n image=ImageOps.exif_transpose(source).convert('RGBA')\n for side in (384,320,256,128):\n  scaled=ImageOps.fit(image,(side,side),Image.Resampling.LANCZOS,centering=(0.5,0.4))\n  canvas=Image.new('RGB',(side,side),'white')\n  canvas.paste(scaled,(0,0),scaled.getchannel('A'))\n  for quality in (86,72,58,45):\n   out=io.BytesIO()\n   canvas.save(out,'WEBP',quality=quality,method=4)\n   if len(out.getvalue())<=16384:\n    print(base64.b64encode(out.getvalue()).decode('ascii'))\n    sys.exit(0)\n raise ValueError('thumbnail exceeds storage cap')";
 for(const a of rows){
  if(!Number.isSafeInteger(a.id)||!Number.isSafeInteger(a.post_id)||!Number.isSafeInteger(a.bytes)||!/^legacy-image\/[a-f0-9]{64}$/.test(a.object_key))throw Error('Unexpected original attachment');
  const previous=a.old_thumbnail?decodeThumbnail(a.old_thumbnail):null;
  const previousSide=previous?inspectRaster(previous)?.width??0:0;
  if(upgrade&&!recrop&&previousSide>=384)continue;
  const file=join(temp,'original-'+a.id);
  run(process.execPath,[cli,'r2','object','get','cloudboard-files/'+a.object_key,'--file',file,'--remote','--config',cfg]);
  if(statSync(file).size!==a.bytes)throw Error('Original length mismatch');
  const data=run('python',['-c',py,file]).trim(),bytes=decodeThumbnail(data);
  if(!bytes)throw Error('Invalid derivative');
  const side=inspectRaster(bytes)?.width??0;
  if(upgrade&&!recrop&&side<=previousSide)continue;
  thumbs.push({...a,data,thumbnail_bytes:bytes.length,side,previousSide});
 }
 console.log(JSON.stringify({mode:apply?'apply':'dry-run',upgrade,recrop,board:b.slug,original_download_level:b.download_level,source_images:thumbs.length,thumbnail_bytes:thumbs.reduce((n,x)=>n+x.thumbnail_bytes,0),sizes:thumbs.map(x=>({from:x.previousSide,to:x.side,bytes:x.thumbnail_bytes}))}));
 if(!apply)process.exitCode=0;
 else if(thumbs.length||!upgrade){
  const q=s=>"'"+String(s).replaceAll("'","''")+"'";
  // A single trigger-backed statement updates the settings and thumbnails
  // atomically, refusing any concurrent change to the verified gallery.
  const statements=[
   "CREATE TABLE cb_finish_gallery_once(id INTEGER PRIMARY KEY);",
   "CREATE TRIGGER cb_finish_gallery_apply AFTER INSERT ON cb_finish_gallery_once BEGIN",
   "SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM boards b JOIN board_groups g ON g.id=b.group_id JOIN legacy_service_board_policies p ON p.board_id=b.id JOIN legacy_live_releases r ON r.source=p.source WHERE b.id="+b.id+" AND b.slug='photo' AND b.group_id="+b.group_id+" AND p.source='dcwx-org-selected' AND b.enabled=1 AND g.members_only=0 AND b.list_level=0 AND b.read_level=0 AND b.read_cost=0 AND b.download_cost=0 AND b.download_level=2"+(upgrade?" AND b.skin='gallery' AND b.gallery_preview=1":"")+") THEN RAISE(ABORT,'gallery_configuration_changed') END;",
   ...(!upgrade?[
   "UPDATE boards SET skin='gallery',gallery_preview=1 WHERE id="+b.id+";",
   "UPDATE board_groups SET name='자료·갤러리' WHERE id="+b.group_id+" AND name='이관 검토 · dcwx-org-selected';",
   "INSERT INTO settings(key,value) VALUES('home_hidden_group_ids','"+b.group_id+"') ON CONFLICT(key) DO UPDATE SET value=CASE WHEN instr(','||settings.value||',',',"+b.group_id+",')>0 THEN settings.value WHEN settings.value='' THEN excluded.value ELSE settings.value||','||excluded.value END;",
   "UPDATE boards SET description=CASE slug WHEN 'patch' THEN '게임 패치 자료' WHEN 'membership' THEN '회원 전용 공간' WHEN 'photo' THEN '사진과 이미지 공유' ELSE description END WHERE group_id="+b.group_id+" AND description='이관 검토용 게시판' AND slug IN('patch','membership','photo');",
   ]:[]),
   ...thumbs.filter(t=>t.old_thumbnail).flatMap(t=>[
    "SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM attachment_thumbnails WHERE attachment_id="+t.id+" AND data_base64="+q(t.old_thumbnail)+") THEN RAISE(ABORT,'thumbnail_changed') END;",
    "DELETE FROM attachment_thumbnails WHERE attachment_id="+t.id+" AND data_base64="+q(t.old_thumbnail)+";"
   ]),
   ...thumbs.map(t=>"INSERT INTO attachment_thumbnails(attachment_id,data_base64,bytes) SELECT a.id,"+q(t.data)+","+t.thumbnail_bytes+" FROM attachments a JOIN posts p ON p.id=a.post_id WHERE a.id="+t.id+" AND a.post_id="+t.post_id+" AND a.object_key="+q(t.object_key)+" AND a.bytes="+t.bytes+" AND a.image_mime="+q(t.image_mime)+" AND a.state='active' AND p.board_id="+b.id+" AND p.deleted=0 AND p.secret=0 ON CONFLICT(attachment_id) DO NOTHING;"),
   ...thumbs.map(t=>"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM attachment_thumbnails WHERE attachment_id="+t.id+" AND data_base64="+q(t.data)+") THEN RAISE(ABORT,'thumbnail_import_incomplete') END;"),
   "END;","INSERT INTO cb_finish_gallery_once VALUES(1);","DROP TABLE cb_finish_gallery_once;"
  ];
  const file=join(temp,'apply.sql');writeFileSync(file,statements.join('\n'),'utf8');
  run(process.execPath,[cli,...d1,'--file',file,'--yes']);
  const result=query("SELECT b.skin,b.gallery_preview,b.download_level,(SELECT COUNT(*) FROM attachment_thumbnails t JOIN attachments a ON a.id=t.attachment_id JOIN posts p ON p.id=a.post_id WHERE p.board_id=b.id) thumbnails FROM boards b WHERE b.id="+b.id)[0];
  if(!result||result.skin!=='gallery'||result.gallery_preview!==1||result.download_level!==2||result.thumbnails<thumbs.length)throw Error('Gallery verification failed');
  console.log(JSON.stringify(result));
 }
}finally{rmSync(temp,{recursive:true,force:true});}

// Offer the exact corresponding source and unmodified third-party notices
// beside distributed assets. The public Git repository is the source host.
import {copyFileSync,existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
const upstream='https://github.com/tinymce/tinymce/tree/5bc197e230d8d626ef1f1ae559bf82a10e758e67';
const language='https://github.com/mklkj/tinymce-i18n/tree/228cac1c64aef41653b2ff54b1acc25300f4fd5c';
function git(...args){
 const r=spawnSync('git',args,{encoding:'utf8',timeout:25000});
 if(r.status!==0)throw Error('Cannot verify source revision');
 return r.stdout.trim();
}
function dependencyNotice(name){
 let p=join('node_modules',name,'LICENSE');
 if(!existsSync(p)&&name==='entities'){
  const folders=readdirSync(join('node_modules','.pnpm')).filter(n=>n.startsWith('entities@'));
  if(folders.length!==1)throw Error('Cannot identify exact entities dependency');
  p=join('node_modules','.pnpm',folders[0],'node_modules','entities','LICENSE');
 }
 return name+'\n'+readFileSync(p,'utf8');
}
export function writeLicenseAssets(out,live){
 const commit=git('rev-parse','HEAD');
 if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Invalid source revision');
 if(live){
  if(git('status','--porcelain','--untracked-files=normal')!=='')throw Error('Commit source before deployment');
  const remote=git('ls-remote','origin','refs/heads/setup/cloudboard').split(/\s+/)[0];
  if(remote!==commit)throw Error('Publish corresponding source before deployment');
 }
 const source='https://github.com/UzuCore/dcwx/tree/'+commit;
 const license=readFileSync('LICENSE','utf8');
 if(!license.includes('GNU GENERAL PUBLIC LICENSE')||!license.includes('Version 3, 29 June 2007')||license.length<30000)throw Error('Missing GPL license text');
 copyFileSync('LICENSE',join(out,'LICENSE.txt'));
 const notices=['CloudBoard third-party notices','TinyMCE Community 8.11.1 and language pack 26.12.7 retain original licenses and notices. See /vendor/tinymce-8.11.1/license.md, notices.txt, lang-license.md, lang-notice.md.','Three.js 0.187.0 (MIT), source: https://github.com/mrdoob/three.js/tree/r187',...['hono','parse5','entities','three'].map(dependencyNotice)].join('\n\n');
 writeFileSync(join(out,'THIRD-PARTY.txt'),notices);
 const vendor=join(out,'vendor','tinymce-8.11.1');
 writeFileSync(join(vendor,'SOURCE.txt'),readFileSync(join(vendor,'SOURCE.txt'),'utf8')+'\nCloudBoard corresponding source: '+source+'\nTinyMCE exact source: '+upstream+'\nLanguage pack exact source: '+language+'\nLicense and source index: /open-source\n');
 writeFileSync(join(out,'open-source.html'),'<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CloudBoard 라이선스 및 소스 코드</title><link rel="stylesheet" href="/style.css"></head><body><main><h1>라이선스 및 소스 코드</h1><p>Copyright CloudBoard contributors · GPL-3.0-or-later. 소프트웨어는 무보증으로 제공됩니다. 라이선스 조건에 따라 사용, 수정, 재배포할 수 있습니다.</p><ul><li><a href="/LICENSE.txt">GNU GPL v3 전문</a></li><li><a href="'+source+'">CloudBoard '+(live?'배포 버전':'로컬 기준 커밋')+' 전체 소스 및 빌드 스크립트</a> ('+commit+')</li><li><a href="/THIRD-PARTY.txt">제3자 라이선스 고지</a></li></ul><h2>TinyMCE Community 8.11.1</h2><p>Copyright Ephox Corporation DBA Tiny Technologies, Inc. · 원본 GPLv2+ 고지 유지, GPL 사용 모드.</p><ul><li><a href="/vendor/tinymce-8.11.1/license.md">라이선스</a> · <a href="/vendor/tinymce-8.11.1/notices.txt">고지</a></li><li><a href="'+upstream+'">해당 버전 소스 및 빌드 스크립트</a> · <a href="https://www.tiny.cloud/get-tiny/self-hosted/">공식 개발 패키지 (8.11.1)</a></li><li><a href="'+language+'">한국어팩 26.12.7 소스</a> · <a href="https://registry.npmjs.org/tinymce-i18n/-/tinymce-i18n-26.12.7.tgz">원본 패키지</a> · <a href="/vendor/tinymce-8.11.1/lang-license.md">한국어팩 라이선스</a> · <a href="/vendor/tinymce-8.11.1/lang-notice.md">고지</a></li></ul><p>공개 소프트웨어 소스는 로그인이나 별도 요금 없이 이용할 수 있습니다. 운영 DB, 인증 비밀값, 사용자 파일은 포함하지 않습니다.</p><p><a href="/">홈</a></p></main></body></html>');
}

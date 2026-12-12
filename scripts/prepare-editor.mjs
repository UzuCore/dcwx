import {copyFileSync,cpSync,mkdirSync,readdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildCrowd} from './build-crowd.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const source=join(root,'node_modules','tinymce'),lang=join(root,'node_modules','tinymce-i18n');
const version=JSON.parse(readFileSync(join(source,'package.json'),'utf8')).version;
if(version!=='8.11.1')throw Error('TinyMCE version mismatch: '+version);
// Never put GPL vendor artifacts in the default public deployment directory.
const localAssets=join(root,'.wrangler','editor-assets');
mkdirSync(localAssets,{recursive:true});
for(const item of readdirSync(join(root,'public'))){
 if(item==='vendor')continue;
 cpSync(join(root,'public',item),join(localAssets,item),{recursive:true});
}
const target=join(localAssets,'vendor','tinymce-'+version);
await buildCrowd(localAssets);
const files=['tinymce.min.js','license.md','notices.txt','themes/silver/theme.min.js','icons/default/icons.min.js','models/dom/model.min.js','skins/ui/oxide/skin.min.css','skins/ui/oxide/content.min.css','skins/content/default/content.min.css','skins/ui/oxide-dark/skin.min.css','skins/ui/oxide-dark/content.min.css','skins/content/dark/content.min.css',...['lists','link','table','fullscreen','wordcount'].map(n=>'plugins/'+n+'/plugin.min.js')];
let total=0;
function copy(from,to){const dest=join(target,to);mkdirSync(dirname(dest),{recursive:true});copyFileSync(from,dest);total+=statSync(dest).size;}
for(const name of files)copy(join(source,name),name);
copy(join(lang,'langs8','ko-KR.js'),'langs/ko-KR.js');
copy(join(lang,'LICENSE.md'),'lang-license.md');
copy(join(lang,'NOTICE.md'),'lang-notice.md');
writeFileSync(join(target,'SOURCE.txt'),'TinyMCE Community 8.11.1, unmodified upstream files. GPLv2+ mode. See license.md and notices.txt. Corresponding development/source package: https://www.tiny.cloud/get-tiny/self-hosted/ (select 8.11.1 Dev Package). Source repository: https://github.com/tinymce/tinymce . Korean translation: tinymce-i18n 26.12.7, see lang-license.md and lang-notice.md; upstream https://www.tiny.cloud/get-tiny/language-packages/ .\n');
console.log('TinyMCE '+version+': '+(files.length+3)+' static files, '+total+' bytes');

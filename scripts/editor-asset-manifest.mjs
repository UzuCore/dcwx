// Exact pinned runtime files and required upstream license/source notices.
export const editorVersion='8.11.1';
export const editorCoreFiles=Object.freeze(['tinymce.min.js','license.md','notices.txt','themes/silver/theme.min.js','icons/default/icons.min.js','models/dom/model.min.js','skins/ui/oxide/skin.min.css','skins/ui/oxide/content.min.css','skins/content/default/content.min.css','skins/ui/oxide-dark/skin.min.css','skins/ui/oxide-dark/content.min.css','skins/content/dark/content.min.css',...['lists','link','table','fullscreen','wordcount'].map(n=>'plugins/'+n+'/plugin.min.js')]);
export const editorVendorFiles=Object.freeze([...editorCoreFiles,'langs/ko-KR.js','lang-license.md','lang-notice.md','SOURCE.txt']);

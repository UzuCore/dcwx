/* CloudBoard editor adapter: plain HTML form integration; no cloud plugins or tracking. */
(() => {
 const textarea=document.getElementById('cb-post-body');
 const format=document.getElementById('cb-body-format');
 const status=document.getElementById('cb-editor-status');
 if(!textarea||!format||!status)return;
 if(!window.tinymce){status.textContent='에디터를 불러오지 못했습니다. 직접 입력할 수 있습니다.';return;}
 const original=textarea.value;
 const originalFormat=format.value;
 const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const plainToHtml=s=>s?'<p>'+escape(s).replace(/\r\n|\r|\n/g,'<br>')+'</p>':'';
 let ready=false;
 const config={
  target:textarea,
  license_key:'gpl',
  base_url:'/vendor/tinymce-8.11.1',
  suffix:'.min',
  language:'ko-KR',
  language_url:'/vendor/tinymce-8.11.1/langs/ko-KR.js',
  language_load:false,
  promotion:false,
  branding:false,
  menubar:false,
  plugins:'lists link table fullscreen wordcount',
  toolbar:'undo redo | blocks | bold italic underline strikethrough | bullist numlist | blockquote | link table | removeformat fullscreen',
  block_formats:'본문=p;제목 2=h2;제목 3=h3;제목 4=h4;인용=blockquote;코드=pre',
  formats:{underline:{inline:'u'},strikethrough:{inline:'s'}},
  valid_elements:'p,br,div,strong/b,em/i,u,s,sub,sup,blockquote,pre,code,h2,h3,h4,ul,ol,li,table,thead,tbody,tfoot,tr,th[colspan|rowspan],td[colspan|rowspan],a[href],hr,span',
  height:400,
  resize:true,
  toolbar_mode:'sliding',
  paste_data_images:false,
  automatic_uploads:false,
  paste_block_drop:true,
  link_default_protocol:'https',
  convert_urls:false,
  link_target_list:false,
  link_rel_list:[],
  table_advtab:false,table_row_advtab:false,table_cell_advtab:false,
  table_appearance_options:false,
  table_default_styles:{},
  content_security_policy:"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'none'; font-src 'self'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';",
  setup(editor){
   editor.on('init',()=>{
    editor.setContent(originalFormat==='html'?original:plainToHtml(original));
    textarea.removeAttribute('required');textarea.maxLength=50000;
    format.value='html';ready=true;
    status.textContent='TinyMCE 8.11.1 · 이미지 파일은 기존 첨부 기능을 이용하세요.';
   });
  }
 };
 window.tinymce.init(config).catch(()=>{
  if(!ready){textarea.value=original;format.value=originalFormat;status.textContent='에디터를 불러오지 못했습니다. 직접 입력할 수 있습니다.';}
 });
})();

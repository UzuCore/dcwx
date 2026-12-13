/* CloudBoard editor adapter: plain HTML form integration; no cloud plugins or tracking. */
(() => {
 const textarea=document.getElementById('cb-post-body');
 const format=document.getElementById('cb-body-format');
 const status=document.getElementById('cb-editor-status');
 if(!textarea||!format||!status)return;
 if(!window.tinymce){status.textContent='에디터를 불러오지 못했습니다. 직접 입력할 수 있습니다.';return;}
 let images=null;
 try{images=textarea.dataset.images?JSON.parse(textarea.dataset.images):null;}catch{}
 const form=textarea.closest('form');
 let uploading=false;
 form?.addEventListener('submit',event=>{if(uploading){event.preventDefault();event.stopImmediatePropagation();status.textContent='이미지 업로드가 끝난 뒤 저장할 수 있습니다.';}},true);
 const escape=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const plainToHtml=s=>s?'<p>'+escape(s).replace(/\r\n|\r|\n/g,'<br>')+'</p>':'';
 let ready=false;
 const dark=document.documentElement.dataset.mode==='dark';
 const config={
  target:textarea,
  license_key:'gpl',
  base_url:'/vendor/tinymce-8.11.1',
  suffix:'.min',
  language:'ko-KR',
  language_url:'/vendor/tinymce-8.11.1/langs/ko-KR.js',
  language_load:false,
  skin:dark?'oxide-dark':'oxide',
  content_css:dark?'dark':'default',
  content_style:':root{color-scheme:light;--editor-bg:#fffdf8;--editor-text:#24231e;--editor-link:#315b94}:root[data-cb-mode="dark"]{color-scheme:dark;--editor-bg:#2b2a26;--editor-text:#f4f0e6;--editor-link:#a7c8f1}body{background-color:var(--editor-bg);color:var(--editor-text);font-family:system-ui,-apple-system,Segoe UI,Malgun Gothic,sans-serif;font-size:14px;line-height:1.6}a{color:var(--editor-link)}',
  promotion:false,
  branding:false,
  menubar:false,
  plugins:'lists link table fullscreen wordcount',
  toolbar:'undo redo | blocks | bold italic underline strikethrough | bullist numlist | blockquote | link table'+(images?.uploadUrl?' cbimage':'')+(images?' cbimages':'')+' | removeformat fullscreen',
  block_formats:'본문=p;제목 2=h2;제목 3=h3;제목 4=h4;인용=blockquote;코드=pre',
  formats:{underline:{inline:'u'},strikethrough:{inline:'s'}},
  valid_elements:(images?.legacy?'@[class],':'')+'p,br,div,strong/b,em/i,u,s,sub,sup,blockquote,pre,code,h2,h3,h4,ul,ol,li,table,thead,tbody,tfoot,tr,th[colspan|rowspan],td[colspan|rowspan],a[href|rel],hr,span'+(images?',img[src|alt|loading|decoding'+(images.legacy?'|width|height':'')+']':''),
  ...(images?.legacy?{valid_classes:{'*':'legacy-size-8 legacy-size-11 legacy-size-14 legacy-size-16 legacy-size-18 legacy-color-yellow legacy-color-white legacy-color-blue legacy-color-red legacy-bg-black legacy-underline legacy-font-sans legacy-align-left legacy-align-center legacy-align-right legacy-align-justify'}}:{}),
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
  content_security_policy:"default-src 'none'; style-src 'self' 'unsafe-inline'; img-src "+(images?"'self'":"'none'")+"; font-src 'self'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';",
  setup(editor){
   if(images){
    const path=id=>images.composeId?'/compose-media/'+id:'/media/'+images.postId+'/'+id;
    const insert=item=>editor.insertContent('<img src="'+path(item.id)+'" alt="'+escape(item.name)+'">');
    const currentItems=()=>window.cbComposeFiles?images.composeId?window.cbComposeFiles.getItems():[...new Map([...images.items.filter(x=>!window.cbComposeFiles.isRemoved(x.id)),...window.cbComposeFiles.getItems()].map(x=>[x.id,x])).values()]:images.items;
    editor.ui.registry.addMenuButton('cbimages',{text:'첨부 이미지',tooltip:'이 글의 이미지 다시 삽입',fetch:callback=>{const items=currentItems();callback(items.length?items.map(item=>({type:'menuitem',text:item.name,onAction:()=>insert(item)})):[{type:'menuitem',text:'등록된 이미지 없음',enabled:false}])}});
    if(images.uploadUrl)editor.ui.registry.addButton('cbimage',{icon:'image',text:'이미지',tooltip:'본문 이미지 업로드',onAction:()=>{
     if(uploading)return;
     const picker=document.createElement('input');picker.type='file';picker.accept='image/png,image/jpeg,image/webp';
     picker.addEventListener('change',async()=>{
      const file=picker.files?.[0];if(!file)return;
      if(file.size<24||file.size>5000000){status.textContent='이미지는 5MB 이하 PNG, JPEG, WebP 파일만 가능합니다.';return;}
      const bookmark=editor.selection.getBookmark(2,true);uploading=true;status.textContent='이미지 업로드 중…';
      try{
       let data;
       if(window.cbComposeFiles)data=await window.cbComposeFiles.upload(file,true);
       else{
        const response=await fetch(images.uploadUrl,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-CB-CSRF':form.querySelector('input[name=csrf]').value,'X-CB-File-Name':encodeURIComponent(file.name),'X-CB-File-Size':String(file.size),'X-CB-Inline-Image':'1'},body:file,credentials:'same-origin'});
        data=await response.json();if(!response.ok||!data.ok)throw Error(data.message||'이미지 업로드 실패');
        if(data.thumbnailEligible&&window.cbAttachThumbnail)await window.cbAttachThumbnail(file,data,images.uploadUrl,form.querySelector('input[name=csrf]').value);
       }
       if(!Number.isSafeInteger(data.id)||data.id<1||data.location!==path(data.id))throw Error('이미지 업로드 실패');
       const item={id:data.id,name:file.name};images.items.push(item);
       editor.focus();try{editor.selection.moveToBookmark(bookmark);}catch{}insert(item);editor.save();status.textContent='이미지가 첨부되었습니다. 저장하면 본문에 표시됩니다.';
      }catch(error){status.textContent=error instanceof Error?error.message:'이미지 업로드 실패';}finally{uploading=false;}
     },{once:true});picker.click();
    }});
   }
   editor.on('init',()=>{
    // Switch only the known, bundled skin CSS. Do not recreate the editor,
    // change its document body or lose unsaved edits, selection or undo.
    const syncAppearance=()=>{
     const mode=document.documentElement.dataset.mode==='dark'?'dark':'light',doc=editor.getDoc();
     if(!doc)return;
     doc.documentElement.dataset.cbMode=mode;
     for(const owner of [document,doc])for(const link of owner.querySelectorAll('link[rel="stylesheet"]')){
      const url=new URL(link.href,location.href);
      if(url.origin!==location.origin||!url.pathname.startsWith('/vendor/tinymce-8.11.1/skins/'))continue;
      const next=url.pathname.replace(/\/ui\/oxide(?:-dark)?\//,'/ui/'+(mode==='dark'?'oxide-dark':'oxide')+'/').replace(/\/content\/(?:default|dark)\//,'/content/'+(mode==='dark'?'dark':'default')+'/');
      if(next!==url.pathname){url.pathname=next;link.href=url.href}
     }
    };
    syncAppearance();
    document.addEventListener('cb-appearance-change',syncAppearance);
    editor.on('remove',()=>document.removeEventListener('cb-appearance-change',syncAppearance));
    editor.setContent(format.value==='html'?textarea.value:plainToHtml(textarea.value));
    textarea.removeAttribute('required');textarea.maxLength=50000;
    format.value='html';ready=true;
    status.textContent='TinyMCE 8.11.1 · '+(images?'본문 이미지 또는 첨부 이미지 메뉴를 이용하세요.':'본문 이미지는 글을 저장한 뒤 수정 화면에서 삽입할 수 있습니다.');
   });
  }
 };
 window.tinymce.init(config).catch(()=>{
  if(!ready){status.textContent='에디터를 불러오지 못했습니다. 직접 입력할 수 있습니다.';}
 });
})();

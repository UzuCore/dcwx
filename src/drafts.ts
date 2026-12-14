import {escapeHtml as e} from './security.ts';
import {MAX_RICH_LENGTH,MAX_TEXT_LENGTH,sanitizeRich,type ImageScope} from './editor.ts';
import {composeId,composeFileIds} from './compose-uploads.ts';
export const DRAFT_TTL=30*86400;
export const draftId=(s:string)=>/^[a-f0-9]{32}$/.test(s)?s:null;
export const draftRevision=(s:string)=>/^\d{1,12}$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):null;
const fields={title:150,body:MAX_RICH_LENGTH,body_format:4,category:50,secret:1,pinned:1,extra_value_1:500,extra_value_2:500,extra_schema_1:40,extra_schema_2:40} as const;
export function draftPayload(input:Record<string,string>,scope?:ImageScope){
 const out:Record<string,string>={};
 for(const [key,max] of Object.entries(fields)){
  const v=input[key];
  if(v===undefined)continue;
  if(typeof v!=='string'||v.length>max||v.includes('\0'))return null;
  out[key]=v;
 }
 if(!['html','text'].includes(out.body_format||'text')||(out.body_format!=='html'&&(out.body||'').length>MAX_TEXT_LENGTH))return null;
 if(out.body_format==='html'&&out.body){
  const clean=sanitizeRich(out.body,scope);
  if(!clean&&(out.body.includes('/compose-media/')||out.body.replace(/<[^>]*>/g,'').trim()))return null;
  out.body=clean?.html||'';
 }
 if((out.secret!==undefined&&!['0','1'].includes(out.secret))||(out.pinned!==undefined&&!['0','1'].includes(out.pinned)))return null;
 if(input.compose_id!==undefined||input.compose_files!==undefined){
  const id=composeId(input.compose_id||''),ids=composeFileIds(input.compose_files||'');
  if(!id||!ids||(ids.length&&!scope?.composeIds))return null;
  out.compose_id=id;out.compose_files=JSON.stringify(ids);
 }
 if(!out.title?.trim()&&!out.body?.trim())return null;
 if(new TextEncoder().encode(JSON.stringify(out)).byteLength>200000)return null;
 return out;
}
export const draftListSql="SELECT id,title,revision,updated_at FROM post_drafts WHERE user_id=? AND board_id=? AND reply_to=? AND updated_at>? ORDER BY updated_at DESC,id LIMIT 50";
export const draftLoadSql="SELECT id,payload,revision,updated_at FROM post_drafts WHERE id=? AND user_id=? AND board_id=? AND reply_to=? AND updated_at>?";
export const draftInsertSql="INSERT INTO post_drafts(id,user_id,board_id,reply_to,title,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING revision,updated_at";
export const draftUpdateSql="UPDATE post_drafts SET title=?,payload=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND user_id=? AND board_id=? AND reply_to=? AND revision=? AND updated_at>? RETURNING revision,updated_at";
export const draftDeleteSql="DELETE FROM post_drafts WHERE id=? AND user_id=? AND board_id=? AND reply_to=? AND revision=? RETURNING id";
export const draftPruneSql="DELETE FROM post_drafts WHERE id IN(SELECT id FROM post_drafts WHERE updated_at<=? ORDER BY updated_at,id LIMIT 20)";
export function draftTools(slug:string,reply:number,id:string){
 return '<h2 class="compose-section-title">임시글</h2><div class="inline" data-draft-tools data-draft-url="/board/'+e(slug)+'/drafts" data-reply="'+reply+'"><input type="hidden" name="draft_id" value="'+e(id)+'"><input type="hidden" name="draft_revision" value="0"><button type="button" class="btn secondary" data-draft-save>임시 저장</button><button type="button" class="btn secondary" data-draft-list>임시글 불러오기</button><button type="button" class="btn secondary" data-draft-new>새 임시글로 저장</button><span class="muted" role="status" data-draft-status>작성 내용은 변경 시 30초마다 자동 저장되며 30일간 보관됩니다. 미등록 첨부파일과 본문 이미지는 24시간만 보관됩니다.</span><div data-draft-picker hidden><label>저장된 임시글<select data-draft-select></select></label><button type="button" class="btn secondary" data-draft-load>불러오기</button><button type="button" class="btn secondary" data-draft-delete>삭제</button></div></div><script src="/drafts.js?v=6" defer></script>';
}

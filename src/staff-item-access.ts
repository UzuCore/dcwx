export const STAFF_ITEM_LIMIT=500;
export const itemKinds=['faq','poll'] as const;
export const itemPermissions=['read','write','hide'] as const;
export type ItemKind=typeof itemKinds[number];
export type ItemPermission=typeof itemPermissions[number];
export const itemKind=(s:string):ItemKind|null=>(itemKinds as readonly string[]).includes(s)?s as ItemKind:null;
export const itemPermission=(s:string):ItemPermission|null=>(itemPermissions as readonly string[]).includes(s)?s as ItemPermission:null;
export const itemRevision=(raw:string)=>/^(0|[1-9]\d{0,15})$/.test(raw)&&Number.isSafeInteger(Number(raw))?Number(raw):null;
export function faqText(raw:Record<string,string>){
 const title=(raw.title??'').trim(),body=(raw.body??'').trim();
 return title&&title.length<=120&&body&&body.length<=8000?{title,body}:null;
}
// Only constant aliases are used by these builders.
export const faqEligible=(alias='f')=>alias+".kind='faq' AND "+alias+".enabled=1 AND "+alias+".min_level=0 AND "+alias+".href='' AND "+alias+".parent_id IS NULL AND "+alias+".starts_at=0 AND "+alias+".ends_at=0 AND "+alias+".body_html IS NULL";
export const faqActive="(SELECT value FROM settings WHERE key='site_content_enabled')='1'";
export const pollEligible=(alias='p')=>alias+".min_level=1 AND "+alias+".reward_points=0 AND "+alias+".closes_at>unixepoch()";
export const itemActorGate="EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.active=1 AND u.role='member')";
export const itemGrantGate=(kind:ItemKind,permission:ItemPermission,item:string,actor:string)=>"EXISTS(SELECT 1 FROM staff_item_grants g JOIN users u ON u.id=g.user_id WHERE g.user_id="+actor+" AND g.kind='"+kind+"' AND g.item_id="+item+" AND g.permission='"+permission+"' AND u.active=1 AND u.role='member')";
export const itemAnySql="SELECT 1 FROM staff_item_grants g JOIN users u ON u.id=g.user_id WHERE g.user_id=? AND u.active=1 AND u.role='member' LIMIT 1";
export type ItemRow={kind:ItemKind;id:number;title:string;enabled:number;revision:number;can_read:number;can_write:number;can_hide:number;body?:string;options?:string};
const caps=(kind?:ItemKind)=>"WITH grants AS MATERIALIZED (SELECT g.item_id,g.kind,MAX(g.permission='read') AS can_read,MAX(g.permission='write') AS can_write,MAX(g.permission='hide') AS can_hide FROM staff_item_grants g JOIN users u ON u.id=g.user_id WHERE g.user_id=? AND u.active=1 AND u.role='member'"+(kind?" AND g.kind='"+kind+"' AND g.item_id=?":"")+" GROUP BY g.kind,g.item_id)";
const faqProjection="SELECT 'faq' AS kind,f.id,f.title,f.enabled,f.revision,g.can_read,g.can_write,g.can_hide";
const pollProjection="SELECT 'poll' AS kind,p.id,p.title,p.enabled,p.visibility_revision AS revision,g.can_read,g.can_write,g.can_hide";
const faqRows=" FROM grants g CROSS JOIN site_content f ON f.id=g.item_id WHERE g.kind='faq' AND "+faqEligible()+" AND "+faqActive;
const pollRows=" FROM grants g CROSS JOIN polls p ON p.id=g.item_id WHERE g.kind='poll' AND "+pollEligible()+" AND (p.enabled=1 OR g.can_write=1)";
export const itemListSql=caps()+' '+faqProjection+faqRows+' UNION ALL '+pollProjection+pollRows+' ORDER BY kind,id LIMIT 200';
export const faqItemSql=caps('faq')+' '+faqProjection+',CASE WHEN g.can_read=1 OR g.can_write=1 THEN f.body ELSE NULL END AS body'+faqRows;
export const pollItemSql=caps('poll')+' '+pollProjection+',CASE WHEN g.can_read=1 OR g.can_write=1 THEN p.options ELSE NULL END AS options'+pollRows;
export const faqWriteSql="UPDATE site_content AS f SET title=?,body=?,updated_by=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND "+faqEligible()+" AND "+faqActive+" AND "+itemGrantGate('faq','write','f.id','?')+" RETURNING id";
export const faqHideSql="UPDATE site_content AS f SET enabled=0,updated_by=?,revision=revision+1,updated_at=unixepoch() WHERE id=? AND revision=? AND "+faqEligible()+" AND "+faqActive+" AND "+itemGrantGate('faq','hide','f.id','?')+" RETURNING id";
export const pollVisibilitySql=(enabled:0|1)=>"UPDATE polls AS p SET enabled="+enabled+" WHERE id=? AND visibility_revision=? AND enabled<>"+enabled+" AND "+pollEligible()+" AND "+itemGrantGate('poll',enabled?'write':'hide','p.id','?')+" RETURNING id";

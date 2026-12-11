import {publicGroup} from './group-access.ts';
export const PRESENTATION_GRANT_CAP=500;
export type PresentationPermission='read'|'write';
export type PresentationRow={id:number;name:string;slug:string;description:string;page_size:number;presentation_revision:number;can_write:number};
export const presentationPermission=(s:string):PresentationPermission|null=>s==='read'||s==='write'?s:null;
export const presentationEligible=(b='b')=>b+".enabled=1 AND "+b+".list_level=0 AND "+b+".read_level=0 AND "+b+".read_cost=0 AND "+b+".download_cost=0 AND "+b+".secret_mode<>2 AND "+publicGroup(b+'.group_id');
const member="u.active=1 AND u.role='member' AND u.withdrawn_at IS NULL";
const admin="EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND role='admin')";
const caps=(detail=false)=>"WITH grants AS MATERIALIZED (SELECT g.board_id,MAX(g.permission='write') AS can_write FROM staff_board_presentation_grants g JOIN users u ON u.id=g.user_id WHERE g.user_id=? AND "+member+(detail?" AND g.board_id=?":"")+" GROUP BY g.board_id)";
const fields="SELECT b.id,b.name,b.slug,b.description,b.page_size,b.presentation_revision,g.can_write FROM grants g CROSS JOIN boards b ON b.id=g.board_id WHERE "+presentationEligible();
export const presentationListSql=caps()+' '+fields+' ORDER BY b.id LIMIT 100';
export const presentationDetailSql=caps(true)+' '+fields;
export const presentationAnySql="SELECT 1 FROM staff_board_presentation_grants g JOIN users u ON u.id=g.user_id CROSS JOIN boards b ON b.id=g.board_id WHERE g.user_id=? AND "+member+" AND "+presentationEligible()+" LIMIT 1";
export const presentationGrantSql="INSERT INTO staff_board_presentation_grants(user_id,board_id,permission) SELECT ?,?,? WHERE "+admin+" ON CONFLICT DO NOTHING RETURNING board_id";
export const presentationRevokeSql="DELETE FROM staff_board_presentation_grants WHERE user_id=? AND board_id=? AND permission=? AND "+admin+" RETURNING board_id";
export const presentationWriteSql="UPDATE boards AS b SET description=?,page_size=? WHERE id=? AND presentation_revision=? AND "+presentationEligible()+" AND EXISTS(SELECT 1 FROM staff_board_presentation_grants g JOIN users u ON u.id=g.user_id WHERE g.user_id=? AND g.board_id=b.id AND g.permission='write' AND "+member+") AND (description<>? OR page_size<>?) RETURNING id";
export function presentationInput(raw:Record<string,string>){
 const description=raw.description,page=raw.page_size;
 if(typeof description!=='string'||description.length>500||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(description)||/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(description)||typeof page!=='string'||!/^(?:[1-4][0-9]|50)$/.test(page))return null;
 return {description:description.replace(/\r\n?/g,'\n').trim(),page_size:Number(page)};
}

import type {Board} from './views';
export type NavBoard=Pick<Board,'id'|'slug'|'group_id'|'name'|'description'>;
export type FrameGroup={id:number;name:string;sort_order:number};
export type Setting={key:string;value:string};
export const settingsSql='SELECT key,value FROM settings';
export const navSql='SELECT id,slug,group_id,name,description FROM boards WHERE enabled=1 AND list_level<=? ORDER BY sort_order,id LIMIT 100';
export const groupsSql='SELECT id,name,sort_order FROM board_groups ORDER BY sort_order,id LIMIT 100';
export const boardSql='SELECT * FROM boards WHERE slug=? AND (enabled=1 OR ?=1)';
export const asSettings=(rows:Setting[])=>Object.fromEntries(rows.map(x=>[x.key,x.value]));
// One D1 transport round trip; all reads remain on the primary.
export async function loadPageFrame(db:D1Database,level:number,admin:boolean,home=false,slug?:string){
 const statements=[db.prepare(settingsSql),db.prepare(navSql).bind(level)];
 if(home)statements.push(db.prepare(groupsSql));
 if(slug!==undefined)statements.push(db.prepare(boardSql).bind(slug,admin?1:0));
 const result=await db.batch(statements);
 return {settings:asSettings(result[0].results as Setting[]),boards:result[1].results as NavBoard[],groups:home?result[2].results as FrameGroup[]:[],board:slug===undefined?null:(result[home?3:2].results[0] as Board|undefined)??null};
}

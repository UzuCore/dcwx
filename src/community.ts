import {intRange} from './security.ts';
import {signedPoints} from './operations.ts';
export type BoardOptions={
 guest_write:number;guest_comment:number;secret_mode:number;comments_enabled:number;good_enabled:number;bad_enabled:number;scrap_enabled:number;
 upload_level:number;upload_count:number;upload_bytes:number;
 write_points:number;comment_points:number;read_cost:number;download_cost:number;
};
export const defaultBoardOptions:BoardOptions={guest_write:0,guest_comment:0,secret_mode:1,comments_enabled:1,good_enabled:1,bad_enabled:0,scrap_enabled:1,upload_level:2,upload_count:10,upload_bytes:20000000,write_points:0,comment_points:0,read_cost:0,download_cost:0};
export const optionKeys=Object.keys(defaultBoardOptions) as (keyof BoardOptions)[];
export function boardOptions(fields:Record<string,string>,existing:BoardOptions=defaultBoardOptions):BoardOptions{
 const limits:Record<keyof BoardOptions,[number,number]>={guest_write:[0,1],guest_comment:[0,1],secret_mode:[0,2],comments_enabled:[0,1],good_enabled:[0,1],bad_enabled:[0,1],scrap_enabled:[0,1],upload_level:[1,10],upload_count:[0,10],upload_bytes:[1,20000000],write_points:[-1000,1000],comment_points:[-1000,1000],read_cost:[0,1000],download_cost:[0,1000]};
 return Object.fromEntries(optionKeys.map(k=>[k,fields[k]===undefined||fields[k]===''?existing[k]:k==='write_points'||k==='comment_points'?signedPoints(fields[k],...limits[k],existing[k]):intRange(fields[k],...limits[k],existing[k])])) as BoardOptions;
}
export function newSecret(mode:number,requested:string){return mode===2?1:mode===1&&requested==='1'?1:0;}
export function profileBio(value:string){return Array.from(value.trim()).slice(0,500).join('');}
export function visibleSecret(secret:number,author:number,user:number,admin:boolean){return !secret||admin||author===user;}

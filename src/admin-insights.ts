import {OP_LIMITS,utcKeys} from './storage.ts';
export const MEMBER_ROLES=['','member','admin'] as const;
export const VERIFIED_FILTERS=['','yes','no'] as const;
export const POINT_KINDS=['','signup','post','comment','adjustment'] as const;
export const POINT_DIRECTIONS=['','credit','debit'] as const;
export function memberExtraFilters(role:string,verified:string){
 if(!(MEMBER_ROLES as readonly string[]).includes(role)||!(VERIFIED_FILTERS as readonly string[]).includes(verified))return null;
 return {where:[...(role?['role=?']:[]),...(verified?[verified==='yes'?'email_verified_at IS NOT NULL':'email_verified_at IS NULL']:[])],args:role?[role]:[]};
}
export function pointFilters(kind:string,direction:string){
 if(!(POINT_KINDS as readonly string[]).includes(kind)||!(POINT_DIRECTIONS as readonly string[]).includes(direction))return null;
 return {sql:(kind?' AND l.kind=?':'')+(direction==='credit'?' AND l.delta>0':direction==='debit'?' AND l.delta<0':''),args:kind?[kind]:[]};
}
export function pointPageTotals(rows:readonly {delta:number}[]){
 let credit=0,debit=0;
 for(const r of rows){if(r.delta>0)credit+=r.delta;else debit-=r.delta;}
 return {credit,debit,net:credit-debit};
}
export type OperationRow={kind:'A'|'B';month_key:string;day_key:string;month_count:number;day_count:number};
export function operationBudgets(rows:readonly OperationRow[],date=new Date()){
 const {day,month}=utcKeys(date);
 return (['A','B'] as const).map(kind=>{
  const r=rows.find(x=>x.kind===kind),limit=OP_LIMITS[kind];
  const daily=r?.day_key===day?r.day_count:0,monthly=r?.month_key===month?r.month_count:0;
  return {kind,daily,monthly,dayLimit:limit.day,monthLimit:limit.month,dayLeft:Math.max(0,limit.day-daily),monthLeft:Math.max(0,limit.month-monthly)};
 });
}
export function maintenanceHealth(last:number,now:number){
 if(!last||last>now)return {state:'unknown',label:'실행 미확인'};
 if(now-last>5400)return {state:'warning',label:'예약 실행 지연'};
 return {state:'normal',label:'최근 실행 확인'};
}

import {escapeHtml as e} from './security.ts';
import {radioOptions,select} from './views.ts';
export type RegistrationPolicy={id:number;notice:string;agreement_required:number;profile_choice:number;created_at:number};
export function registrationPolicyInput(raw:Record<string,string>){
 const notice=(raw.notice||'').trim(),required=raw.agreement_required,choice=raw.profile_choice;
 if(notice.length>4000||!['0','1'].includes(required)||!['0','1'].includes(choice)||(required==='1'&&!notice))return null;
 return {notice,agreement_required:Number(required),profile_choice:Number(choice)};
}
export async function registrationPolicy(db:D1Database,raw:string|undefined){
 if(!raw||raw==='0')return null;
 if(!/^[1-9]\d{0,15}$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw Error('Invalid registration policy setting');
 const p=await db.prepare('SELECT id,notice,agreement_required,profile_choice,created_at FROM registration_policies WHERE id=?').bind(Number(raw)).first<RegistrationPolicy>();
 if(!p)throw Error('Registration policy missing');
 return p;
}
export function registrationFields(p:RegistrationPolicy|null){
 if(!p)return '';
 return '<input type="hidden" name="signup_policy" value="'+p.id+'">'+(p.notice?'<div class="registration-notice"><h2>가입 안내</h2><div class="post-body">'+e(p.notice)+'</div></div>':'')+
 (p.agreement_required?'<label><input type="checkbox" name="signup_agree" value="1" required> 위 가입 안내 내용을 확인하고 동의합니다.</label>':'')+
 (p.profile_choice?radioOptions('공개 프로필','signup_public',[[0,'비공개 (기본값)'],[1,'닉네임·자기소개·등록한 사진 공개']],0):'');
}
export function signupChoice(p:RegistrationPolicy|null,fields:Record<string,string>,ts:number){
 if(!p)return fields.signup_policy&&fields.signup_policy!=='0'?null:{id:null,agreed:null,public:0};
 if(fields.signup_policy!==String(p.id)||(p.agreement_required&&fields.signup_agree!=='1')||(!p.profile_choice&&fields.signup_public==='1')||(fields.signup_public!==undefined&&!['0','1'].includes(fields.signup_public)))return null;
 return {id:p.id,agreed:p.agreement_required?ts:null,public:p.profile_choice&&fields.signup_public==='1'?1:0};
}
export const signupSql="INSERT INTO users(username,email,display_name,password_hash,level,signup_policy_id,signup_agreed_at,profile_public) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key='registration' AND value='1') AND EXISTS(SELECT 1 FROM settings WHERE key='registration_policy_id' AND value=?) ON CONFLICT DO NOTHING RETURNING id";

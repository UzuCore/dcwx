import {digest,escapeHtml as e,randomToken,validEmail} from './security.ts';
export const RECOVERY_SECONDS=30*86400;
export const EMAIL_TTL=900;
export type ChallengeAction='login'|'register'|'recover'|'password-reset';
export type ChallengeConfig={TURNSTILE_REQUIRED?:string;TURNSTILE_SITE_KEY?:string;TURNSTILE_SECRET_KEY?:string};
export type MailBinding={send(message:{to:string;from:string;subject:string;text:string}):Promise<unknown>};
export type MailConfig={EMAIL?:MailBinding;EMAIL_FROM?:string};
export const tokenFormat=(value:string)=>/^[a-f0-9]{64}$/.test(value);
export function challengeMode(config:ChallengeConfig):'off'|'ready'|'invalid'{
 if((!config.TURNSTILE_REQUIRED||config.TURNSTILE_REQUIRED==='0')&&!config.TURNSTILE_SITE_KEY&&!config.TURNSTILE_SECRET_KEY)return 'off';
 return config.TURNSTILE_SITE_KEY&&config.TURNSTILE_SECRET_KEY?'ready':'invalid';
}
export function challengeMarkup(config:ChallengeConfig,action:ChallengeAction){
 const mode=challengeMode(config);
 if(mode==='off')return '';
 if(mode==='invalid')return '<p class="error">보안 인증 설정을 확인해야 합니다.</p>';
 return '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script><div class="cf-turnstile" data-sitekey="'+e(config.TURNSTILE_SITE_KEY)+'" data-action="'+action+'"></div>';
}
export async function verifyChallenge(config:ChallengeConfig,db:D1Database,response:string,action:ChallengeAction,hostname:string,remoteip:string|undefined,fetcher:typeof fetch=fetch){
 const mode=challengeMode(config);
 if(mode==='off')return true;
 if(mode!=='ready'||!response||response.length>2048)return false;
 try{
  const reply=await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:config.TURNSTILE_SECRET_KEY,response,...(remoteip?{remoteip}:{})})});
  if(!reply.ok)return false;
  const result=await reply.json() as {success?:boolean;hostname?:string;action?:string};
  if(result.success!==true||result.hostname!==hostname||result.action!==action)return false;
  // Provider redemption can be eventually consistent. The database unique key closes that race.
  const redeemed=await db.prepare('INSERT INTO challenge_redemptions(token_hash,expires_at) VALUES (?,unixepoch()+600) ON CONFLICT DO NOTHING RETURNING token_hash').bind(await digest(response)).first();
  return !!redeemed;
 }catch{return false;}
}
export function mailReady(config:MailConfig){return !!config.EMAIL&&typeof config.EMAIL.send==='function'&&!!config.EMAIL_FROM&&validEmail(config.EMAIL_FROM);}
export async function issueEmailChallenge(config:MailConfig,db:D1Database,user:{id:number;email:string}){
 if(!mailReady(config))return false;
 const value=randomToken(),hash=await digest(value);
 const row=await db.prepare('INSERT INTO email_challenges(user_id,email,token_hash,expires_at) SELECT id,email,?,unixepoch()+900 FROM users WHERE id=? AND email=? AND active=1 AND role=\'member\' AND email_verified_at IS NULL ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,token_hash=excluded.token_hash,expires_at=excluded.expires_at RETURNING user_id').bind(hash,user.id,user.email).first();
 if(!row)return false;
 try{
  await config.EMAIL!.send({from:config.EMAIL_FROM!,to:user.email,subject:'CloudBoard 이메일 인증',text:'CloudBoard 이메일 인증 코드입니다. 로그인 상태에서 회원정보의 이메일 인증 화면에 입력하세요.\n\n'+value+'\n\n15분 동안 유효하며, 요청하지 않았다면 무시하세요.'});
  return true;
 }catch{
  await db.prepare('DELETE FROM email_challenges WHERE user_id=? AND token_hash=?').bind(user.id,hash).run();
  return false;
 }
}
export async function confirmEmailChallenge(db:D1Database,userId:number,value:string){
 if(!tokenFormat(value))return false;
 const result=await db.prepare("UPDATE users SET email_verified_at=unixepoch() WHERE id=? AND active=1 AND role='member' AND email_verified_at IS NULL AND EXISTS(SELECT 1 FROM email_challenges t WHERE t.user_id=users.id AND t.email=users.email AND t.token_hash=? AND t.expires_at>unixepoch()) RETURNING id").bind(userId,await digest(value)).first();
 return !!result;
}
export async function maintainIdentity(db:D1Database,ts:number){
 const results=await db.batch([
  db.prepare('DELETE FROM challenge_redemptions WHERE token_hash IN (SELECT token_hash FROM challenge_redemptions WHERE expires_at<=? ORDER BY expires_at LIMIT 200)').bind(ts),
  db.prepare('DELETE FROM email_challenges WHERE user_id IN (SELECT user_id FROM email_challenges WHERE expires_at<=? ORDER BY expires_at,user_id LIMIT 100)').bind(ts)
 ]);
 return {challenges:results[0].meta.changes,emailChallenges:results[1].meta.changes};
}
export function memberState(user:{active:number;withdrawn_at:number|null;recovery_blocked:number},ts:number){
 return user.withdrawn_at!==null?(user.recovery_blocked?'복구 제한':user.withdrawn_at+RECOVERY_SECONDS<=ts?'탈퇴·복구 만료':'탈퇴·복구 가능'):user.active?'정상':'차단';
}

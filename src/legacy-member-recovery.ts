import {mailbox} from './mail.ts';
import type {SocialConfig} from './social-login.ts';
export type LegacyRecoveryEnv=Pick<SocialConfig,'OAUTH_CONFIG_KEY'>&{DB:D1Database};
type Member={email:string};
type Proof={provider:string;subjectHash:string};
export function normalizeRecoveryEmail(raw:string){
 const value=raw.trim().toLowerCase();return mailbox(value)?value:null;
}
export async function legacyRecoveryKey(secret:string,kind:'email'|'google',value:string){
 if(!/^[a-f0-9]{64}$/.test(secret))throw Error('legacy_recovery_key');
 const key=await crypto.subtle.importKey('raw',Uint8Array.from(secret.match(/../g)!,s=>parseInt(s,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('CloudBoard:legacy-member:v1:'+kind+':'+value));
 return Array.from(new Uint8Array(mac),v=>v.toString(16).padStart(2,'0')).join('');
}
// Once every released roster has a claim, no HMAC work or no-op INSERT is
// needed on routine logins. A future imported/released roster is still seen.
const memberSql="SELECT u.email FROM users u WHERE u.id=? AND u.role='member' AND u.active=1 AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL AND EXISTS(SELECT 1 FROM legacy_live_releases r WHERE NOT EXISTS(SELECT 1 FROM legacy_content_claims c WHERE c.source=r.source AND c.user_id=u.id))";
// Prefer stable Google identity. A different known Google identity must not
// claim by email, or claim a second historical account. Verified email-only
// members can recover without a Google binding.
export const legacyAutoClaimSql=`INSERT INTO legacy_content_claims(source,source_id,user_id,actor_id)
 SELECT k.source,k.source_id,u.id,a.id FROM legacy_member_recovery_keys k
 JOIN legacy_live_releases r ON r.source=k.source
 JOIN users u ON u.id=? AND u.role='member' AND u.active=1 AND u.withdrawn_at IS NULL AND u.email_verified_at IS NOT NULL AND u.email=?
 JOIN users a ON a.id=COALESCE((SELECT id FROM users WHERE id=r.actor_id AND active=1 AND role='admin' AND withdrawn_at IS NULL),(SELECT id FROM users WHERE active=1 AND role='admin' AND withdrawn_at IS NULL ORDER BY id LIMIT 1))
 WHERE k.state='ready'
 AND ((? IS NOT NULL AND k.google_key=?)
 OR (k.email_key=? AND (? IS NULL OR k.google_key IS NULL) AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM legacy_member_recovery_keys g WHERE g.source=k.source AND g.google_key=?))))
 AND (? IS NULL OR EXISTS(SELECT 1 FROM social_accounts s WHERE s.user_id=u.id AND s.subject_hash=? AND s.admin_email_hash IS NULL))
 AND NOT EXISTS(SELECT 1 FROM legacy_content_claims c WHERE c.source=k.source AND (c.source_id=k.source_id OR c.user_id=u.id))
 ON CONFLICT DO NOTHING RETURNING source`;
export async function recoverLegacyMember(env:LegacyRecoveryEnv,userId:number,proof?:Proof){
 if(!Number.isSafeInteger(userId)||userId<=0||!env.OAUTH_CONFIG_KEY||!/^[a-f0-9]{64}$/.test(env.OAUTH_CONFIG_KEY))return 0;
 if(proof?.provider==='google'&&!/^[a-f0-9]{64}$/.test(proof.subjectHash))return 0;
 const member=await env.DB.prepare(memberSql).bind(userId).first<Member>();
 if(!member)return 0;
 const email=normalizeRecoveryEmail(member.email);
 if(!email)return 0;
 const emailKey=await legacyRecoveryKey(env.OAUTH_CONFIG_KEY,'email',email);
 const sub=proof?.provider==='google'&&/^[a-f0-9]{64}$/.test(proof.subjectHash)?proof.subjectHash:null;
 const googleKey=sub?await legacyRecoveryKey(env.OAUTH_CONFIG_KEY,'google',sub):null;
 const result=await env.DB.prepare(legacyAutoClaimSql).bind(userId,member.email,googleKey,googleKey,emailKey,googleKey,googleKey,googleKey,sub,sub).all();
 return result.results.length;
}
// A temporarily unavailable recovery index must not interrupt authentication.
// Every future verified sign-in retries the same idempotent claim.
export async function tryRecoverLegacyMember(env:LegacyRecoveryEnv,userId:number,proof?:Proof){
 try{return await recoverLegacyMember(env,userId,proof)}
 catch{console.warn('CloudBoard legacy member recovery retry required');return 0}
}

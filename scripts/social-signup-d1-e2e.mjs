// Only a disposable Wrangler local fixture. Never use production bindings.
import assert from 'node:assert/strict';
import {getPlatformProxy} from 'wrangler';
import {createSocialMember,socialSignupPolicy} from '../src/social-signup.ts';
import {digest,randomToken} from '../src/security.ts';
import {encryptOAuthConfig,oauthEntries,oauthSettingKey} from '../src/oauth-config.ts';
import {providerClientHash} from '../src/oauth-providers.ts';
const state=process.env.CB_TEST_STATE||'';
assert.match(state,/CloudBoard-oauth-v38-[a-f0-9]{32}[\\/]state[\\/]v3$/);
const proxy=await getPlatformProxy({configPath:'wrangler.jsonc',remoteBindings:false,envFiles:[],persist:{path:state}});
const db=proxy.env.DB;
try{
 assert.equal((await db.prepare('SELECT count(*) n FROM users').first()).n,1);
 const env={OAUTH_CONFIG_KEY:'a'.repeat(64)},origin='http://127.0.0.1:8797';
 const config={enabled:true,clientId:'1234567890-fixture.apps.googleusercontent.com',secret:'synthetic-google-secret',origin};
 const key=oauthSettingKey('google'),cipher=await encryptOAuthConfig(env,'google',config);
 await db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').bind(key,cipher).run();
 const x=(await oauthEntries(env,origin,[{key,value:cipher}]))[0],client=await providerClientHash('google',config),identity={email:'local-signup@invalid.test',subjectHash:await digest('google-sub:local-fixture')};
 const p=await socialSignupPolicy(db);assert.ok(p.enabled&&!p.policy);
 const token=await digest(randomToken()),expiry=Math.floor(Date.now()/1000)+604800;
 const u=await createSocialMember(db,x,identity,client,p,{},token,expiry);assert.ok(u);
 const row=await db.prepare('SELECT u.role,u.email_verified_at,u.level,a.subject_hash,s.token_hash FROM users u JOIN social_accounts a ON a.user_id=u.id JOIN sessions s ON s.user_id=u.id WHERE u.id=?').bind(u.id).first();
 assert.equal(row.role,'member');assert.equal(row.level,2);assert.ok(row.email_verified_at);assert.equal(row.subject_hash,identity.subjectHash);assert.equal(row.token_hash,token);
 assert.equal(await createSocialMember(db,x,identity,client,p,{},await digest(randomToken()),expiry),null);
 assert.equal((await db.prepare('SELECT count(*) n FROM users').first()).n,2);
 assert.equal((await db.prepare("SELECT count(*) n FROM audit_log WHERE action='social.signup'").first()).n,1);
 // Confirm that a failed final session insert rolls back the account and link.
 await assert.rejects(createSocialMember(db,x,{email:'rollback-signup@invalid.test',subjectHash:await digest('google-sub:rollback-fixture')},client,p,{},token,expiry));
 assert.equal((await db.prepare('SELECT count(*) n FROM users').first()).n,2);
 assert.equal((await db.prepare('SELECT count(*) n FROM social_accounts').first()).n,1);
 await db.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id).run();
 await db.prepare('DELETE FROM social_accounts WHERE user_id=?').bind(u.id).run();
 await db.prepare('DELETE FROM audit_log WHERE actor_id=?').bind(u.id).run();
 await db.prepare('DELETE FROM users WHERE id=?').bind(u.id).run();
 await db.prepare('DELETE FROM settings WHERE key=?').bind(key).run();
 console.log('PASS actual local D1 atomic signup, session, duplicate protection and rollback');
}finally{await proxy.dispose()}

import { maintainStorage } from './storage';
import { maintainCommunications } from './communications';
import { maintainIdentity } from './identity';
import {pruneVisits} from './stats';
import {prunePresence} from './online-presence';
import {pruneReports} from './moderation';
import {pruneBulk} from './admin-bulk';
import {prunePasswordResets} from './password-reset';
import {prunePopular} from './popular-search';
import {settleExpiry} from './point-expiry';
import {pruneSocial} from './social-login';
import {pruneSignupEmails} from './signup-email';
import {maintainComposeUploads} from './compose-uploads';
export async function maintain(db:D1Database,bucket:R2Bucket|undefined,ts:number){
 // Expiry indexes + bounded batches prevent one cron invocation from scanning/deleting the entire database.
 const sessions=await db.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<=? ORDER BY expires_at LIMIT 200)').bind(ts).run();
 const limits=await db.prepare('DELETE FROM rate_limits WHERE key IN (SELECT key FROM rate_limits WHERE expires_at<=? ORDER BY expires_at LIMIT 200)').bind(ts).run();
 const communications=await maintainCommunications(db,ts);
 const identity=await maintainIdentity(db,ts);
 const attachments=bucket?await maintainStorage(db,bucket,ts):0;
 const composeUploads=bucket?await maintainComposeUploads(db,bucket,ts):0;
 const visits=await pruneVisits(db,ts);
 const presence=await prunePresence(db,ts);
 const reports=await pruneReports(db,ts);
 const bulk=await pruneBulk(db,ts);
 const passwordResets=await prunePasswordResets(db,ts);
 const popular=await prunePopular(db,ts);
 const expiredPoints=await settleExpiry(db);
 const social=await pruneSocial(db,ts);
 const signupEmails=await pruneSignupEmails(db,ts);
 await db.prepare('UPDATE operation_status SET maintenance_at=? WHERE id=1 AND maintenance_at<?').bind(ts,ts).run();
 return {sessions:sessions.meta.changes,limits:limits.meta.changes,attachments,composeUploads,visits:visits.meta.changes,presence:presence.meta.changes,reports:reports.meta.changes,bulk:bulk.meta.changes,passwordResets:passwordResets.meta.changes,popular:popular.meta.changes,expiredPoints:expiredPoints.results.length,social:social.meta.changes,signupEmails:signupEmails.meta.changes,...communications,...identity};
}

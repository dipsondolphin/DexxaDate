import {platformPrivacyOrigins} from './platform-privacy.mjs';
import {randomUUID} from 'node:crypto';
import {activeSession,authAudit} from './auth-store.mjs';
import {json,sign} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {privateExport} from './privacy-export.mjs';

export const privacyPurposes=[
 {id:'optional_email_updates',label:'Optional product emails',description:'Allow optional product news when an email service is activated. Conversation and support alerts have separate choices in Notifications. Account security messages are separate.'},
 {id:'optional_product_analytics',label:'Optional product analytics',description:'Allow optional product-usage analytics when a reviewed analytics system is activated.'},
];
const noticeVersion='privacy-controls-2026-11-05';
export function accountPrivacy(db,{tx,matches,password,mfa}) {
 const platformOrigins=platformPrivacyOrigins(db);
 db.exec(`CREATE TABLE IF NOT EXISTS privacy_settings(account TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS privacy_consents(account TEXT NOT NULL,purpose TEXT NOT NULL,granted INTEGER NOT NULL,notice_version TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(account,purpose));
 CREATE TABLE IF NOT EXISTS privacy_consent_events(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,purpose TEXT NOT NULL,granted INTEGER NOT NULL,notice_version TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS privacy_history_account ON privacy_consent_events(account,id);
 CREATE TABLE IF NOT EXISTS privacy_deletion_requests(id TEXT PRIMARY KEY,account TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,cancelled_at TEXT);
 CREATE UNIQUE INDEX IF NOT EXISTS privacy_pending_account ON privacy_deletion_requests(account) WHERE status='pending_review';`);
 function snapshot(account) {
  return{version:db.prepare('SELECT version FROM privacy_settings WHERE account=?').get(account)?.version||0,noticeVersion,
   purposes:privacyPurposes.map(p=>({...p,granted:Boolean(db.prepare('SELECT granted FROM privacy_consents WHERE account=? AND purpose=?').get(account,p.id)?.granted)})),
   preferenceHistory:db.prepare('SELECT purpose,granted,notice_version,created_at FROM privacy_consent_events WHERE account=? ORDER BY id DESC LIMIT 20').all(account),
   deletionRequests:db.prepare('SELECT id,status,created_at,cancelled_at FROM privacy_deletion_requests WHERE account=? ORDER BY created_at DESC LIMIT 20').all(account),
   optionalEmailActive:false,optionalAnalyticsActive:false,erasureWorkflowActive:true,reviewRequired:true};
 }
 function proof(claims,user,body) {
  activeSession(db,claims,{allowPrivacy:true});
  if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==user.password)throw new DomainError(409,'Credentials changed. Sign in again.');
  return mfa.consumeForRecovery(claims.sub,body.code,'privacy_controls');
 }
 async function credentials(body,account) {
  password(body.password);const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(account);
  if(!await matches(body.password,user))throw new DomainError(403,'Current password is incorrect');return user;
 }
 function validProof(result) {if(result.denied)throw new DomainError(result.denied,result.message);}
 return {
  async cancel(req) {
   const b=await json(req);password(b.password);
   if(typeof b.email!=='string'||b.email.length>254)throw new DomainError(400,'Enter your registered email address');
   const user=db.prepare('SELECT * FROM accounts WHERE email=?').get(b.email.trim().toLowerCase());
   if(!await matches(b.password,user))throw new DomainError(403,'Unable to confirm this cancellation');
   const result=tx(()=>{
    const current=db.prepare('SELECT * FROM accounts WHERE id=?').get(user.id);
    if(!current||current.password!==user.password)throw new DomainError(403,'Unable to confirm this cancellation');
    if(!current.deletion_requested_at)throw new DomainError(409,'There is no pending deletion request to cancel');
    if(db.prepare('SELECT 1 FROM privacy_deletion_requests WHERE account=? AND erasure_started_at IS NOT NULL AND completed_at IS NULL').get(user.id))throw new DomainError(409,'Erasure has started and can no longer be cancelled');
    const factor=mfa.consumeForRecovery(user.id,b.code,'privacy_controls');if(factor.denied)return factor;
    const now=new Date().toISOString();db.prepare("UPDATE privacy_deletion_requests SET status='cancelled',cancelled_at=?,version=version+1 WHERE account=? AND status NOT IN ('completed','cancelled')").run(now,user.id);
    db.prepare("UPDATE privacy_erasure_jobs SET status='cancelled',lease=NULL,lease_until=0 WHERE account=? AND status<>'completed'").run(user.id);
    db.prepare('UPDATE accounts SET deletion_requested_at=NULL WHERE id=?').run(user.id);
    authAudit(db,user.id,'privacy.deletion_cancelled','');return{status:'cancelled',signInRequired:true};
   });validProof(result);return result;
  },
  async route(req,url,claims) {
   const p=url.pathname;
   if(p==='/privacy'&&req.method==='GET')return snapshot(claims.sub);
   if(p==='/privacy/consents'&&req.method==='PUT') {
    const b=await json(req);
    if(!Number.isSafeInteger(b.version)||b.version<0||b.noticeVersion!==noticeVersion||!b.choices||typeof b.choices!=='object'||Array.isArray(b.choices)||Object.keys(b.choices).length!==privacyPurposes.length||privacyPurposes.some(p=>typeof b.choices[p.id]!=='boolean'))throw new DomainError(400,'Review the current privacy notice and choose both preferences');
    return tx(()=>{activeSession(db,claims,{allowPrivacy:true});db.prepare('INSERT OR IGNORE INTO privacy_settings VALUES(?,0)').run(claims.sub);
     const current=snapshot(claims.sub);if(current.version!==b.version)throw new DomainError(409,'Privacy choices changed. Refresh before saving.');
     const now=new Date().toISOString();for(const purpose of privacyPurposes)if(current.purposes.find(p=>p.id===purpose.id).granted!==b.choices[purpose.id]){
      db.prepare('INSERT INTO privacy_consents VALUES(?,?,?,?,?) ON CONFLICT(account,purpose) DO UPDATE SET granted=excluded.granted,notice_version=excluded.notice_version,updated_at=excluded.updated_at').run(claims.sub,purpose.id,Number(b.choices[purpose.id]),noticeVersion,now);
      db.prepare('INSERT INTO privacy_consent_events(account,purpose,granted,notice_version,created_at) VALUES(?,?,?,?,?)').run(claims.sub,purpose.id,Number(b.choices[purpose.id]),noticeVersion,now);
     }
     db.prepare('UPDATE privacy_settings SET version=version+1 WHERE account=?').run(claims.sub);return snapshot(claims.sub);
    });
   }
   if(p==='/privacy/export'&&req.method==='POST') {
    const body=await json(req),user=await credentials(body,claims.sub);validProof(tx(()=>{const factor=proof(claims,user,body);if(factor.denied)return factor;if(db.prepare("SELECT count(*) AS n FROM auth_audit WHERE account=? AND event='privacy.export_requested' AND created_at>?").get(claims.sub,new Date(Date.now()-3600000).toISOString()).n>=5)throw new DomainError(429,'Up to five export requests are available per hour');authAudit(db,claims.sub,'privacy.export_requested','');return factor;}));
    const local=privateExport(db,'auth',claims.sub),origins={profiles:process.env.PROFILE_URL||'http://127.0.0.1:4103',relationships:process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102',referrals:process.env.REFERRAL_URL||'http://127.0.0.1:4104',membership:process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105',hospitality:process.env.HOSPITALITY_URL||'http://127.0.0.1:4107',...platformOrigins};
    const results=await Promise.all(Object.entries(origins).map(async([service,origin])=>{
     try {const r=await fetch(origin+'/internal/privacy-export',{headers:{Authorization:'Bearer '+sign({sub:'privacy-service',scope:'privacy-export',account:claims.sub})},signal:AbortSignal.timeout(1800)});
      if(r.status===409)throw new DomainError(409,'This account requires a larger asynchronous export. No partial download was produced.');
      if(!r.ok)throw Error();const data=await r.json();if(data.account!==claims.sub||data.service!==service||data.complete!==true)throw Error();return[service,data.datasets];
     }catch(e){if(e.status)throw e;throw new DomainError(503,'Your full export could not be collected. No partial download was produced. Try again when all account services are available.');}
    }));
    const result={format:'solace-personal-data-v1',account:claims.sub,generatedAt:new Date().toISOString(),complete:true,scope:'Account-owned records and authored contributions. Other members’ private submissions, staff notes and credentials are excluded.',services:{auth:local.datasets,...Object.fromEntries(results)}};
    if(Buffer.byteLength(JSON.stringify(result))>8*1024*1024)throw new DomainError(409,'This account requires a larger asynchronous export. No partial download was produced.');
    tx(()=>{activeSession(db,claims,{allowPrivacy:true});authAudit(db,claims.sub,'privacy.export_prepared','');});return result;
   }
   if(p==='/privacy/deletion'&&req.method==='POST') {
    const body=await json(req);if(body.confirmation!=='REQUEST ACCOUNT DELETION')throw new DomainError(400,'Confirm your account deletion request');
    const user=await credentials(body,claims.sub);
    const result=tx(()=>{const factor=proof(claims,user,body);if(factor.denied)return factor;
     const id=randomUUID(),now=new Date().toISOString(),held=Boolean(db.prepare('SELECT 1 FROM privacy_holds WHERE account=? AND active=1').get(claims.sub));db.prepare('INSERT INTO privacy_deletion_requests(id,account,status,created_at) VALUES(?,?,?,?)').run(id,claims.sub,held?'held':'pending_review',now);
     db.prepare('UPDATE accounts SET deletion_requested_at=?,auth_version=auth_version+1 WHERE id=?').run(now,claims.sub);
     db.prepare('DELETE FROM privacy_export_chunks WHERE account=?').run(claims.sub);db.prepare('DELETE FROM privacy_export_pages WHERE account=?').run(claims.sub);db.prepare('DELETE FROM privacy_export_snapshots WHERE account=?').run(claims.sub);db.prepare("UPDATE privacy_export_jobs SET status='cancelled',key_envelope=NULL,lease=NULL,lease_until=0 WHERE account=?").run(claims.sub);
     db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(now,claims.sub);
     db.prepare('UPDATE mfa_challenges SET used_at=? WHERE account=? AND used_at IS NULL').run(now,claims.sub);
     db.prepare('UPDATE account_actions SET used_at=? WHERE account=? AND used_at IS NULL').run(now,claims.sub);
     db.prepare("UPDATE auth_mail SET payload='',status='expired',lease=NULL WHERE action_id IN (SELECT id FROM account_actions WHERE account=?)").run(claims.sub);
     authAudit(db,claims.sub,'privacy.deletion_requested',id);return{id,status:held?'held':'pending_review',accountAccessDisabled:true,erasureComplete:false,message:`Request ${id.slice(0,8)} recorded. All sessions are revoked and new discovery is disabled. Global Admin review is required before permanent erasure. You can cancel before erasure starts using your password and MFA if enabled.`};
    });validProof(result);
    try{const billing=await fetch((process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105')+'/internal/billing/shutdown',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'auth-service',scope:'privacy-billing',account:claims.sub,action:'shutdown',exp:Math.floor(Date.now()/1000)+60})},body:'{}',signal:AbortSignal.timeout(1200)});result.billingStopStatus=billing.ok?'queued':'unavailable';}catch{result.billingStopStatus='unavailable';}
    result.message+=result.billingStopStatus==='queued'?' Recurring-billing cancellation is queued and must be confirmed before erasure.':' Billing cancellation is waiting for the billing service. Erasure will wait for provider confirmation; contact Support if renewal is imminent.';
    return result;
   }
   throw new DomainError(404,'Not found');
  },
 };
}

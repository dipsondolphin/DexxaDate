import {platformPrivacyOrigins} from './platform-privacy.mjs';
import {randomUUID} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {actor,json,secret,sign} from './runtime.mjs';
import {activeSession,authAudit,digest} from './auth-store.mjs';
import {accountFingerprint,initErasureFence} from './erasure-fence.mjs';

export const erasureSteps=['checks','hospitality','relationships','profiles','referrals','membership','auth'];
export function erasureCoordinator(db,{tx,matches,password,mfa,beforeAuthErase=async()=>{},clearLoginAttempts}){
 const columns=db.prepare('PRAGMA table_info(privacy_deletion_requests)').all().map(c=>c.name);
 for(const [name,type]of[['version','INTEGER NOT NULL DEFAULT 0'],['erasure_started_at','TEXT'],['completed_at','TEXT']])if(!columns.includes(name))db.exec(`ALTER TABLE privacy_deletion_requests ADD COLUMN ${name} ${type}`);
 db.exec(`CREATE TABLE IF NOT EXISTS privacy_erasure_jobs(id TEXT PRIMARY KEY,request_id TEXT UNIQUE NOT NULL,account TEXT NOT NULL,status TEXT NOT NULL,cursor INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',receipts TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL,completed_at TEXT);
 CREATE INDEX IF NOT EXISTS privacy_erasure_ready ON privacy_erasure_jobs(status,next_attempt,lease_until);
 CREATE TABLE IF NOT EXISTS privacy_holds(account TEXT PRIMARY KEY,active INTEGER NOT NULL,reason TEXT NOT NULL,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS privacy_review_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,request_id TEXT NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS privacy_worker_health(id INTEGER PRIMARY KEY CHECK(id=1),last_seen_at TEXT NOT NULL);`);
 initErasureFence(db,'auth');
 const origins={profiles:process.env.PROFILE_URL||'http://127.0.0.1:4103',relationships:process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102',referrals:process.env.REFERRAL_URL||'http://127.0.0.1:4104',membership:process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105',hospitality:process.env.HOSPITALITY_URL||'http://127.0.0.1:4107',...platformPrivacyOrigins(db)};
 if(origins.platform&&!erasureSteps.includes('platform'))erasureSteps.splice(erasureSteps.length-1,0,'platform');
 function audit(request,who,event,note=''){db.prepare('INSERT INTO privacy_review_audit(request_id,actor,event,note,created_at) VALUES(?,?,?,?,?)').run(request,who,event,note,new Date().toISOString());}
 async function staff(req,claims){
  const session=activeSession(db,claims);if(!session.mfa_enabled||session.mfa_method!=='totp')throw new DomainError(403,'Global Admin access requires an authenticator-confirmed session');
  try{const r=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/staff/me',{headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(1200)});if(!r.ok)throw new DomainError(r.status===403?403:503,'Global Admin authorization unavailable');if((await r.json()).role!=='global_admin')throw new DomainError(403,'Restricted to Global Admin');}catch(e){throw e.status?e:new DomainError(503,'Staff authority unavailable');}
  activeSession(db,claims);
 }
 function request(id){const r=db.prepare('SELECT rowid AS cursor,* FROM privacy_deletion_requests WHERE id=?').get(id);if(!r)throw new DomainError(404,'Deletion request not found');return r;}
 function view(r){const j=db.prepare('SELECT id,status,cursor,attempts,next_attempt,last_error,receipts,completed_at FROM privacy_erasure_jobs WHERE request_id=?').get(r.id),hold=db.prepare('SELECT active,reason,updated_at FROM privacy_holds WHERE account=?').get(r.account);return{...r,hold:hold?.active?hold:null,job:j?{...j,step:j.status==='completed'?'completed':erasureSteps[j.cursor]||'completed',receipts:JSON.parse(j.receipts)}:null};}
 async function checks(account){
  if(db.prepare("SELECT 1 FROM moderation_appeals WHERE account=? AND status='pending'").get(account))throw new DomainError(409,'unresolved_safety_cases');
  const results=await Promise.all(Object.entries(origins).map(async([service,origin])=>{try{const r=await fetch(origin+'/internal/privacy-erasure/check',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'privacy-coordinator',scope:'privacy-erasure-check',account})},body:'{}',signal:AbortSignal.timeout(1500)});if(!r.ok)throw Error();const v=await r.json();if(v.service!==service||typeof v.ready!=='boolean')throw Error();return{service,...v};}catch{throw new DomainError(503,'participant_unavailable');}}));
  const blocked=results.find(v=>!v.ready);if(blocked)throw new DomainError(409,['unresolved_safety_cases','other_member_reservations','platform_cleanup_pending','provider_cleanup_required','financial_reconciliation_required'].includes(blocked.reason)?blocked.reason:'participant_conflict');return results;
 }
 function eraseAuth(job){
  for(const table of ['notification_mail_payloads','notification_mail_receipts'])db.prepare('DELETE FROM '+table+' WHERE account=?').run(job.account);
  const user=db.prepare('SELECT email FROM accounts WHERE id=?').get(job.account),run=(sql,...a)=>db.prepare(sql).run(...a),anon='erased-'+job.id;
  if(user)for(const purpose of ['verify','reset'])run('DELETE FROM action_requests WHERE request_key=?',digest(secret+'|'+purpose+'|'+user.email));
  if(user)clearLoginAttempts(user.email);
  if(user)run('DELETE FROM moderation_access_limits WHERE key=?',digest(secret+'|moderation|'+user.email));
  run('DELETE FROM fraud_reviews WHERE subject=?',job.account);
  run('DELETE FROM network_risk_signals WHERE account=?',job.account);
  run('DELETE FROM network_risk_audit WHERE account=? OR actor=?',job.account,job.account);
  run('DELETE FROM location_privacy WHERE account=?',job.account);
  run('DELETE FROM identity_events WHERE attempt_id IN (SELECT id FROM identity_attempts WHERE account=?)',job.account);
  for(const table of ['identity_attestations','identity_notices','identity_audit','identity_attempts'])run(`DELETE FROM ${table} WHERE account=?`,job.account);
  run("UPDATE identity_audit SET actor=?,note='' WHERE actor=?",anon,job.account);
  for(const table of ['moderation_access','moderation_notices','moderation_appeals','moderation_audit','moderation_cases'])run(`DELETE FROM ${table} WHERE account=?`,job.account);
  run("UPDATE moderation_cases SET created_by=?,staff_note='' WHERE created_by=?",anon,job.account);
  run("UPDATE moderation_cases SET resolved_by=? WHERE resolved_by=?",anon,job.account);
  run("UPDATE moderation_appeals SET reviewed_by=?,staff_note='' WHERE reviewed_by=?",anon,job.account);
  run("UPDATE moderation_audit SET actor=?,note='' WHERE actor=?",anon,job.account);
  run('DELETE FROM auth_mail WHERE action_id IN (SELECT id FROM account_actions WHERE account=?)',job.account);
  for(const table of ['privacy_export_chunks','privacy_export_pages','privacy_export_snapshots','privacy_export_jobs','account_actions','sessions','trusted_devices','mfa_recovery','mfa_challenges','mfa_factors','mfa_failures','auth_audit','privacy_consents','privacy_consent_events','privacy_settings'])run(`DELETE FROM ${table} WHERE account=?`,job.account);
  run("UPDATE privacy_holds SET account=?,reason='',updated_by='' WHERE account=?",anon,job.account);
  run("UPDATE privacy_review_audit SET actor=?,note='' WHERE actor=?",anon,job.account);
  run("UPDATE privacy_review_audit SET note='' WHERE request_id IN (SELECT id FROM privacy_deletion_requests WHERE account=?)",job.account);
  run('UPDATE privacy_erasure_jobs SET account=? WHERE account=?',anon,job.account);
  run('UPDATE privacy_deletion_requests SET account=? WHERE account=?',anon,job.account);run('DELETE FROM accounts WHERE id=?',job.account);
  const erasedAt=new Date().toISOString(),hash=accountFingerprint(job.account);run('INSERT OR IGNORE INTO privacy_erasure_receipts VALUES(?,?,?,?)',hash,job.id,erasedAt,job.account);
  return{service:'auth',job:job.id,accountHash:hash,erased:true,erasedAt};
 }
 async function runOne(){
  const job=tx(()=>{
   const now=Date.now();db.prepare('INSERT INTO privacy_worker_health VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at').run(new Date(now).toISOString());
   const j=db.prepare("SELECT * FROM privacy_erasure_jobs WHERE ((status IN ('queued','retry') AND next_attempt<=?) OR (status='running' AND lease_until<=?)) ORDER BY created_at,id LIMIT 1").get(now,now);if(!j)return null;
   const r=request(j.request_id);if(!['approved','processing'].includes(r.status)||db.prepare('SELECT 1 FROM privacy_holds WHERE account=? AND active=1').get(j.account))return null;
   const lease=randomUUID();db.prepare("UPDATE privacy_erasure_jobs SET status='running',lease=?,lease_until=? WHERE id=?").run(lease,now+120000,j.id);
   if(j.cursor>0&&!r.erasure_started_at){db.prepare("UPDATE privacy_deletion_requests SET status='processing',erasure_started_at=?,version=version+1 WHERE id=?").run(new Date(now).toISOString(),r.id);audit(r.id,'worker','erasure.started');}
   return{...j,lease,status:'running'};
  });
  if(!job)return{processed:false};const step=erasureSteps[job.cursor];
  try{
   if(step==='checks')await checks(job.account);
   if(step==='auth')await beforeAuthErase(job.account);
   let receipt;
   if(step!=='checks'&&step!=='auth'){
    const r=await fetch(origins[step]+'/internal/privacy-erasure/erase',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'privacy-coordinator',scope:'privacy-erasure',account:job.account,job:job.id,lease:job.lease})},body:'{}',signal:AbortSignal.timeout(step==='platform'?45000:5000)});
    const v=await r.json();
    if(r.status===409)throw new DomainError(409,['unresolved_safety_cases','other_member_reservations','platform_cleanup_pending','provider_cleanup_required','financial_reconciliation_required'].includes(v.message??v.error)?v.message??v.error:'participant_conflict');
    if(!r.ok)throw new DomainError(503,'participant_unavailable');
    if(step==='platform'&&v.service===step&&v.job===job.id&&v.cleanupProgress===true)return tx(()=>{
     const advanced=db.prepare("UPDATE privacy_erasure_jobs SET status='queued',lease=NULL,lease_until=0,attempts=0,next_attempt=? WHERE id=? AND lease=? AND status='running'").run(Date.now()+1000,job.id,job.lease).changes;
     return {processed:Boolean(advanced),job:job.id,step,status:advanced?'cleanup_progress':'lease_lost'};
    });
    if(v.service!==step||v.job!==job.id||v.accountHash!==accountFingerprint(job.account)||v.erased!==true)throw new DomainError(503,'invalid_participant_receipt');receipt=v;
   }
   return tx(()=>{
    const current=db.prepare("SELECT * FROM privacy_erasure_jobs WHERE id=? AND lease=? AND status='running'").get(job.id,job.lease);if(!current)return{processed:false,status:'lease_lost'};
    if(db.prepare('SELECT 1 FROM privacy_holds WHERE account=? AND active=1').get(job.account))throw new DomainError(409,'identity_retention_hold');
    if(step==='auth'){
     const previous=JSON.parse(current.receipts);for(const service of Object.keys(origins)){const r=previous[service];if(r?.service!==service||r.job!==job.id||r.accountHash!==accountFingerprint(job.account)||r.erased!==true)throw new DomainError(503,'invalid_participant_receipt');}
     receipt=eraseAuth(job);
    }
    const receipts=JSON.parse(current.receipts);if(receipt)receipts[step]=receipt;const complete=step==='auth',now=new Date().toISOString();
    db.prepare('UPDATE privacy_erasure_jobs SET status=?,cursor=cursor+1,attempts=0,next_attempt=0,lease=NULL,lease_until=0,last_error=\'\',receipts=?,account=?,completed_at=? WHERE id=?').run(complete?'completed':'queued',JSON.stringify(receipts),complete?'erased-'+job.id:job.account,complete?now:null,job.id);
    if(complete){db.prepare("UPDATE privacy_deletion_requests SET status='completed',completed_at=?,version=version+1 WHERE id=?").run(now,job.request_id);audit(job.request_id,'worker','erasure.completed');}
    return{processed:true,job:job.id,step,status:complete?'completed':'queued'};
   });
  }catch(error){
   const blocked=error.status===409,code=['unresolved_safety_cases','other_member_reservations','participant_conflict','invalid_participant_receipt','identity_redaction_pending','identity_retention_hold','platform_cleanup_pending','provider_cleanup_required','financial_reconciliation_required'].includes(error.message)?error.message:'participant_unavailable';
   return tx(()=>{const current=db.prepare("SELECT * FROM privacy_erasure_jobs WHERE id=? AND lease=? AND status='running'").get(job.id,job.lease);if(!current)return{processed:false,status:'lease_lost'};const attempts=current.attempts+1,status=blocked?'blocked':attempts>=5?'failed':'retry';
    db.prepare('UPDATE privacy_erasure_jobs SET status=?,attempts=?,next_attempt=?,lease=NULL,lease_until=0,last_error=? WHERE id=?').run(status,attempts,Date.now()+Math.min(300000,1000*2**attempts),code,job.id);
    if(blocked)db.prepare("UPDATE privacy_deletion_requests SET status='blocked',version=version+1 WHERE id=?").run(job.request_id);audit(job.request_id,'worker','erasure.'+status,code);return{processed:true,job:job.id,step,status};});
  }
 }
 return{
  async internalRoute(req,url,a){
   if(url.pathname==='/internal/privacy/run'&&req.method==='POST'&&a.scope==='privacy-worker'&&a.sub==='erasure-worker'){await json(req);return runOne();}
   if(url.pathname==='/internal/privacy/permit'&&req.method==='POST'&&a.scope==='erasure-participant'){
    const b=await json(req),j=typeof b.job==='string'?db.prepare("SELECT * FROM privacy_erasure_jobs WHERE id=? AND status='running' AND lease=? AND lease_until>?").get(b.job,b.lease,Date.now()):null;
    if(!j||a.sub!==b.service+'-service'||erasureSteps[j.cursor]!==b.service||j.account!==b.account||request(j.request_id).status!=='processing')throw new DomainError(403,'No current erasure permit');return{authorized:true};
   }
   throw new DomainError(403,'Internal privacy worker authorization required');
  },
  async staffRoute(req,url,claims){
   await staff(req,claims);
   if(url.pathname==='/privacy/staff/requests'&&req.method==='GET'){
    const before=url.searchParams.get('before');if(before!==null&&(!/^[1-9]\d{0,15}$/.test(before)||!Number.isSafeInteger(Number(before))))throw new DomainError(400,'Invalid queue cursor');
    const rows=db.prepare('SELECT rowid AS cursor,* FROM privacy_deletion_requests WHERE (? IS NULL OR rowid<?) ORDER BY rowid DESC LIMIT 31').all(before,before?Number(before):null),items=rows.slice(0,30);audit('',claims.sub,'queue.viewed');return{items:items.map(view),nextCursor:rows.length>30?String(items.at(-1).cursor):null,workerLastSeenAt:db.prepare('SELECT last_seen_at FROM privacy_worker_health WHERE id=1').get()?.last_seen_at||null};
   }
   const match=url.pathname.match(/^\/privacy\/staff\/requests\/([a-f0-9-]{36})$/);if(!match)throw new DomainError(404,'Not found');
   if(req.method==='GET')return{...view(request(match[1])),audit:db.prepare('SELECT actor,event,note,created_at FROM privacy_review_audit WHERE request_id=? ORDER BY id DESC LIMIT 50').all(match[1])};
   if(req.method!=='POST')throw new DomainError(405,'Method not allowed');const b=await json(req);password(b.password);
   if(!Number.isSafeInteger(b.version)||b.version<0||!['hold','release','approve','retry'].includes(b.action)||typeof b.note!=='string'||b.note.trim().length<10||b.note.length>1000)throw new DomainError(400,'Current version, action and a 10–1000 character review note are required');
   if(b.action==='approve'&&b.confirmation!=='APPROVE PERMANENT ERASURE')throw new DomainError(400,'Confirm permanent erasure explicitly');
   const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,user))throw new DomainError(403,'Current password is incorrect');
   await staff(req,claims);
   const result=tx(()=>{
    activeSession(db,claims);if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==user.password)throw new DomainError(409,'Credentials changed');
    const r=request(match[1]);if(r.version!==b.version)throw new DomainError(409,'Request changed. Refresh before reviewing again');if(['completed','cancelled'].includes(r.status))throw new DomainError(409,'This request is closed');if(r.account===claims.sub)throw new DomainError(403,'Another Global Admin must review this request');
    const factor=mfa.confirmErasureReview(claims.sub,b.code);if(factor.denied)return factor;
    const j=db.prepare('SELECT * FROM privacy_erasure_jobs WHERE request_id=?').get(r.id),held=db.prepare('SELECT 1 FROM privacy_holds WHERE account=? AND active=1').get(r.account),now=new Date().toISOString();let status;
    if(b.action==='hold'||b.action==='release'){
     if(r.erasure_started_at)throw new DomainError(409,'Erasure has started and cannot be put on hold or reversed');if(b.action==='release'&&!held)throw new DomainError(409,'No active hold exists');
     db.prepare('INSERT INTO privacy_holds VALUES(?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET active=excluded.active,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=excluded.updated_at').run(r.account,Number(b.action==='hold'),b.note.trim(),claims.sub,now);
     status=b.action==='hold'?'held':'pending_review';if(j)db.prepare("UPDATE privacy_erasure_jobs SET status=?,lease=NULL,lease_until=0 WHERE id=?").run(b.action==='hold'?'held':'blocked',j.id);
    }else{
     if(held)throw new DomainError(409,'Release the retention hold before erasure');
     if(b.action==='approve'&&r.erasure_started_at)throw new DomainError(409,'Use retry for a started erasure');
     if(b.action==='retry'&&(!j||!['blocked','failed'].includes(j.status)))throw new DomainError(409,'Only a blocked or failed job can be retried');
     if(b.action==='retry'&&!['blocked','processing','approved'].includes(r.status))throw new DomainError(409,'A fresh permanent-erasure approval is required after releasing a hold');
     if(j&&['running','queued','retry'].includes(j.status))throw new DomainError(409,'An erasure job is already active');
     if(j)db.prepare("UPDATE privacy_erasure_jobs SET status='queued',attempts=0,next_attempt=0,last_error='',lease=NULL,lease_until=0 WHERE id=?").run(j.id);
     else db.prepare("INSERT INTO privacy_erasure_jobs(id,request_id,account,status,created_at) VALUES(?,?,?,'queued',?)").run(randomUUID(),r.id,r.account,now);
     status=r.erasure_started_at?'processing':'approved';
    }
    db.prepare('UPDATE privacy_deletion_requests SET status=?,version=version+1 WHERE id=?').run(status,r.id);audit(r.id,claims.sub,'review.'+b.action,b.note.trim());return view(request(r.id));
   });if(result.denied)throw new DomainError(result.denied,result.message);return result;
  },
 };
}

import {randomBytes,createHash} from 'node:crypto';
import {json,sign,actor,checkAccountSession} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {availableAccounts} from './account-availability.mjs';
import {initNotifications,notificationSettings,validateNotificationChoices,notificationNotice,emailAllowed,inQuietHours,deliveryView,expireNotificationJobs,notificationAttemptLimit} from './notification-store.mjs';
const digest=value=>createHash('sha256').update(value).digest('hex'),jobId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
export function notificationDelivery(db,{transaction,clock=Date.now}={}){
 initNotifications(db);let running=false;const inFlight=new Map();
 function row(id){return db.prepare('SELECT * FROM notification_outbox WHERE id=?').get(id);}
 function cancel(r,reason){
  db.prepare(`UPDATE notification_outbox SET cancel_requested=1,
   status=CASE WHEN status='leased' THEN status WHEN handoff_uncertain=1 THEN 'failed' ELSE 'cancelled' END,
   last_error=CASE WHEN status<>'leased' AND handoff_uncertain=1 THEN 'handoff_unconfirmed' ELSE ? END,updated_at=?
   WHERE id=? AND status IN ('queued','retry','blocked','leased')`).run(reason,clock(),r.id);
 }
 async function allowed(r){const p=notificationSettings(db,r.account),n=db.prepare('SELECT * FROM notifications WHERE id=? AND account=?').get(r.notification_id,r.account);if(!n||n.read_at)return'already_read';if(r.cancel_requested||!emailAllowed(p,r.category))return'preferences_changed';if(!(await availableAccounts([r.account])).has(r.account))return'account_unavailable';if(['messages','connections'].includes(r.category)){const c=db.prepare('SELECT * FROM connections WHERE id=?').get(r.reference);if(!c||![c.initiator,c.recipient].includes(r.account)||c.status==='closed'||db.prepare('SELECT 1 FROM blocks WHERE (actor=? AND subject=?) OR (actor=? AND subject=?)').get(c.initiator,c.recipient,c.recipient,c.initiator)||r.category==='messages'&&(c.status!=='accepted'||c.paused))return'connection_unavailable';if((await availableAccounts([c.initiator,c.recipient],{verifiedOnly:true})).size!==2)return'connection_unavailable';const fresh=db.prepare('SELECT * FROM connections WHERE id=?').get(r.reference);if(!fresh||fresh.status==='closed'||r.category==='messages'&&(fresh.status!=='accepted'||fresh.paused)||db.prepare('SELECT 1 FROM blocks WHERE (actor=? AND subject=?) OR (actor=? AND subject=?)').get(c.initiator,c.recipient,c.recipient,c.initiator))return'connection_unavailable';}return null;}
 function staff(a){const role=!a.scope&&db.prepare('SELECT role FROM staff_members WHERE account=?').get(a.sub)?.role;if(!['global_admin','admin','support'].includes(role)||!a.mfaEnabled||a.mfaMethod!=='totp')throw new DomainError(403,'An authenticator-confirmed delivery operator is required');return role;}
 function activeLease(r,leaseHash,now){
  return r?.status==='leased'&&r.lease_hash===leaseHash&&r.lease_until>now&&r.expires_at>now;
 }
 async function permit(id,lease){
  const hash=digest(lease);
  let r=row(id);
  if(!activeLease(r,hash,clock()))return{allow:false};
  const denied=await allowed(r);
  r=row(id);
  const now=clock();
  if(!activeLease(r,hash,now)||r.cancel_requested||denied)return{allow:false};
  const settings=notificationSettings(db,r.account);
  if(!emailAllowed(settings,r.category))return{allow:false};
  if(inQuietHours(settings,now))return{allow:false,reason:'quiet_hours'};
  return{allow:true,jobId:r.id,account:r.account,category:r.category,createdAt:r.created_at,expiresAt:r.expires_at};
 }
 function deferReady(id,reason,delay){
  db.prepare("UPDATE notification_outbox SET next_attempt=?,last_error=?,updated_at=? WHERE id=? AND status IN ('queued','retry')")
   .run(clock()+delay,reason,clock(),id);
 }
 async function broker(jobId,lease,receiptOnly,signal){
  const response=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/notification-delivery',{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'notification-worker',scope:'notification-delivery'})},
   body:JSON.stringify(receiptOnly?{jobId,lease,receiptOnly:true}:{jobId,lease}),
   signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
  });
  if(!response.ok)throw Error('Delivery broker unavailable');
  const result=await response.json();
  const statuses=receiptOnly?['unknown','pending','unconfirmed','failed','accepted','preview']:
   ['preview','accepted','blocked','cancelled','retry','failed','deferred'];
  if(!statuses.includes(result?.status)||!Number.isSafeInteger(result.attempts)||result.attempts<0||
   result.attempts>notificationAttemptLimit)throw Error('Invalid delivery receipt');
  return result;
 }
 function finish(r,leaseHash,status,reason='',next=0,attempts=r.attempts,uncertain=false){
  const safeReason=/^[a-z_0-9]{1,60}$/.test(reason)?reason:'';
  const now=clock();
  const update=db.prepare(`UPDATE notification_outbox SET status=?,attempts=?,handoff_uncertain=?,lease_hash='',lease_until=0,next_attempt=?,last_error=?,updated_at=?
   WHERE id=? AND status='leased' AND lease_hash=? AND lease_until>?`)
   .run(status,attempts,Number(uncertain),next,safeReason,now,r.id,leaseHash,now);
  return update.changes?{processed:true,status}:{processed:false};
 }
 function waitForReceipt(r,leaseHash){
  const now=clock(),retryAt=now+60000;
  // The old lease must stop authorizing new work while the worker waits for a recorded outcome.
  const update=db.prepare(`UPDATE notification_outbox SET lease_hash='',lease_until=?,next_attempt=?,last_error='delivery_unavailable',updated_at=?
   WHERE id=? AND status='leased' AND lease_hash=? AND lease_until>?`).run(retryAt,retryAt,now,r.id,leaseHash,now);
  return{processed:false,deferred:Boolean(update.changes)};
 }
 function complete(r,leaseHash,result,recovering){
  const {status,attempts}=result;
  const uncertain=status==='unconfirmed'||result.uncertain===true||Boolean(r.handoff_uncertain);
  const now=clock(),retryAt=Number.isSafeInteger(result.retryAt)?result.retryAt:0;
  if(['accepted','preview'].includes(status))return finish(r,leaseHash,status,'',0,attempts);
  if(status==='unknown'&&r.attempts>0)return finish(r,leaseHash,'failed','handoff_unconfirmed');
  if(status==='failed')return finish(r,leaseHash,status,result.reason,0,attempts);
  if(r.cancel_requested||status==='cancelled'){
   return finish(r,leaseHash,uncertain?'failed':'cancelled',uncertain?'handoff_unconfirmed':r.last_error||result.reason,0,attempts);
  }
  if(r.expires_at<=now||attempts>=notificationAttemptLimit){
   const reason=uncertain?'handoff_unconfirmed':r.expires_at<=now?(attempts?'delivery_window_ended':'expired'):'attempt_limit';
   return finish(r,leaseHash,attempts||uncertain?'failed':'cancelled',reason,0,attempts);
  }
  if(status==='blocked')return finish(r,leaseHash,status,result.reason,0,attempts);
  if(recovering)return finish(r,leaseHash,'retry','worker_interrupted',Math.min(r.expires_at,Math.max(now,retryAt)),attempts,uncertain);
  const delay=result.reason==='quiet_hours'?300000:60000*2**Math.max(0,attempts-1);
  return finish(r,leaseHash,'retry',result.reason,Math.min(r.expires_at,Math.max(now+delay,retryAt)),attempts,uncertain);
 }
 async function run(){
  if(running)return{processed:false,busy:true};
  running=true;
  try{
   const now=clock();
   expireNotificationJobs(db,now);
   db.prepare('INSERT INTO notification_worker_health VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at').run(now);
   let r=db.prepare(`SELECT * FROM notification_outbox
    WHERE next_attempt<=? AND (status IN ('queued','retry') OR status='leased' AND lease_until<=?)
    ORDER BY created_at,id LIMIT 1`).get(now,now);
   if(!r)return{processed:false};
   const recovering=r.status==='leased'||r.attempts>=notificationAttemptLimit;
   if(!recovering){
    let denied;
    try{denied=await allowed(r);}
    catch{deferReady(r.id,'authority_unavailable',60000);return{processed:false,deferred:true};}
    if(denied){cancel(r,denied);return{processed:true,status:row(r.id)?.status};}
    if(inQuietHours(notificationSettings(db,r.account),clock())){
     deferReady(r.id,'quiet_hours',300000);
     return{processed:false,quiet:true};
    }
   }

   const lease=randomBytes(32).toString('base64url'),leaseHash=digest(lease),claimedAt=clock();
   const claimed=db.prepare(`UPDATE notification_outbox SET status='leased',lease_hash=?,lease_until=?,updated_at=?
    WHERE id=? AND status=? AND lease_hash=? AND next_attempt<=? AND
    (status='leased' AND lease_until<=? OR status IN ('queued','retry') AND cancel_requested=0 AND expires_at>?)`)
    .run(leaseHash,claimedAt+60000,claimedAt,r.id,r.status,r.lease_hash,claimedAt,claimedAt,claimedAt);
   if(!claimed.changes)return{processed:false};

   const controller=new AbortController();
   inFlight.set(r.account,controller);
   let result;
   try{result=await broker(r.id,lease,recovering,controller.signal);}
   catch{return waitForReceipt(r,leaseHash);}
   finally{inFlight.delete(r.account);}
   r=row(r.id);
   if(!r||r.status!=='leased'||r.lease_hash!==leaseHash)return{processed:false};
   return complete(r,leaseHash,result,recovering);
  }finally{running=false;}
 }
 return{run,stopAccount(account){
  inFlight.get(account)?.abort();
  for(const job of db.prepare("SELECT id FROM notification_outbox WHERE account=? AND status IN ('queued','retry','blocked','leased')").all(account)){
   cancel(job,'account_unavailable');
  }
 },
 async route(req,url,a){const p=url.pathname;
 if(p.startsWith('/internal/notifications/')){if(req.method!=='POST')throw new DomainError(405,'Method not allowed');const b=await json(req);if(p==='/internal/notifications/run'&&a.sub==='notification-worker'&&a.scope==='notification-worker')return run();if(p==='/internal/notifications/permit'&&a.sub==='auth-notification-broker'&&a.scope==='notification-permit'){if(!jobId(b.jobId)||typeof b.lease!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(b.lease))throw new DomainError(400,'Valid delivery lease required');return permit(b.jobId,b.lease);}throw new DomainError(403,'Scoped notification authority required');}
 if(a.scope)throw new DomainError(403,'Member notification session required');expireNotificationJobs(db,clock());
 if(p==='/notification-preferences'){
 if(req.method==='PUT'){const b=await json(req),choices=validateNotificationChoices(b);await checkAccountSession(req);transaction(()=>{const prior=notificationSettings(db,a.sub);if(prior.version!==b.version)throw new DomainError(409,'Notification choices changed. Refresh before saving');const now=clock(),version=prior.version+1;db.prepare('INSERT INTO notification_preferences VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET message_alerts=excluded.message_alerts,connection_alerts=excluded.connection_alerts,email_enabled=excluded.email_enabled,email_messages=excluded.email_messages,email_connections=excluded.email_connections,email_support=excluded.email_support,email_safety=excluded.email_safety,quiet_enabled=excluded.quiet_enabled,quiet_start=excluded.quiet_start,quiet_end=excluded.quiet_end,time_zone=excluded.time_zone,version=excluded.version,notice_version=excluded.notice_version,updated_at=excluded.updated_at').run(a.sub,Number(b.messageAlerts),Number(b.connectionAlerts),Number(b.emailEnabled),Number(b.emailMessages),Number(b.emailConnections),Number(b.emailSupport),Number(b.emailSafety),Number(b.quietEnabled),b.quietStart,b.quietEnd,b.timeZone,version,notificationNotice,now);db.prepare('INSERT INTO notification_preference_events VALUES(?,?,?,?,?)').run(a.sub,version,JSON.stringify({...choices,version}),notificationNotice,now);for(const r of db.prepare("SELECT * FROM notification_outbox WHERE account=? AND status IN ('queued','retry','blocked','leased')").all(a.sub))if(!emailAllowed(b,r.category))cancel(r,'preferences_changed');});}
 else if(req.method!=='GET')throw new DomainError(405,'Method not allowed');return{...notificationSettings(db,a.sub),noticeVersion:notificationNotice};}
 if(p==='/notification-deliveries'&&req.method==='GET'){const before=Number(url.searchParams.get('before')||Number.MAX_SAFE_INTEGER);if(!Number.isSafeInteger(before)||before<1)throw new DomainError(400,'Invalid delivery cursor');const rows=db.prepare('SELECT rowid AS cursor,* FROM notification_outbox WHERE account=? AND rowid<? ORDER BY rowid DESC LIMIT 21').all(a.sub,before);return{items:rows.slice(0,20).map(r=>({...deliveryView(r),cursor:String(r.cursor)})),nextCursor:rows.length>20?String(rows[19].cursor):null};}
 const action=p.match(/^\/(?:staff\/)?notification-deliveries\/([a-f0-9]{32})\/(cancel|retry)$/);if(action&&req.method==='POST'){const b=await json(req);await checkAccountSession(req);a=actor(req);const role=p.startsWith('/staff/')?staff(a):null;return transaction(()=>{const r=row(action[1]);if(!r||!role&&r.account!==a.sub)throw new DomainError(404,'Delivery not found');if(role&&(typeof b.note!=='string'||b.note.trim().length<5||b.note.length>500))throw new DomainError(400,'A recovery note is required');if(action[2]==='cancel')cancel(r,'cancelled_by_member');else{if(r.status!=='blocked'||r.expires_at<=clock()||r.attempts>=notificationAttemptLimit||!emailAllowed(notificationSettings(db,r.account),r.category))throw new DomainError(409,'Only an eligible blocked delivery can be retried');db.prepare("UPDATE notification_outbox SET status='queued',cancel_requested=0,next_attempt=0,last_error='' WHERE id=?").run(r.id);}if(role)db.prepare('INSERT INTO operations_audit(actor,role,event,reference,note,created_at) VALUES(?,?,?,?,?,?)').run(a.sub,role,'notification.'+action[2],r.id,b.note.trim(),new Date().toISOString());return deliveryView(row(r.id));});}
 if(p==='/staff/notification-delivery'&&req.method==='GET'){const role=staff(a),status=url.searchParams.get('status')||'blocked';if(!['queued','retry','blocked','failed','accepted','preview','cancelled','leased'].includes(status))throw new DomainError(400,'Invalid delivery filter');db.prepare('INSERT INTO operations_audit(actor,role,event,reference,note,created_at) VALUES(?,?,?,?,?,?)').run(a.sub,role,'notification.queue_viewed','notification-queue','',new Date().toISOString());return{counts:db.prepare('SELECT status,count(*) count FROM notification_outbox GROUP BY status').all(),workerLastSeen:db.prepare('SELECT last_seen_at FROM notification_worker_health WHERE id=1').get()?.last_seen_at||null,items:db.prepare('SELECT * FROM notification_outbox WHERE status=? ORDER BY created_at DESC LIMIT 30').all(status).map(deliveryView)};}
 throw new DomainError(404,'Notification route not found');
 }};
}

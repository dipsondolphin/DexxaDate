import {createHash} from 'node:crypto';
import {json,sign} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {notificationAttemptLimit,notificationTTL} from './notification-store.mjs';
import {accountRestriction} from './moderation-store.mjs';
import {notificationMailConfig,initNotificationMail,sealNotification,openNotification,notificationPreview} from './notification-mail-store.mjs';
export async function sendNotificationMail(payload,config,id){
 let response;
 try{
  response=await fetch('https://api.resend.com/emails',{
   method:'POST',
   redirect:'error',
   headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json','Idempotency-Key':'solace-notification/'+id},
   body:JSON.stringify({from:payload.from,to:[payload.to],subject:payload.subject,text:payload.text}),
   signal:AbortSignal.timeout(5000),
  });
 }catch{
  throw Object.assign(new Error('provider_unavailable'),{retryable:true,uncertain:true});
 }
 const body=await response.json().catch(()=>null);
 if(!response.ok){
  const concurrent=response.status===409&&body?.name==='concurrent_idempotent_requests';
  const uncertain=response.status>=500||concurrent;
  const retryable=response.status===429||uncertain;
  const header=response.headers.get('retry-after');
  const retryDelayMs=retryable&&/^\d{1,10}$/.test(header??'')?Math.min(Number(header)*1000,notificationTTL):0;
  throw Object.assign(new Error('provider_http_'+response.status),{retryable,uncertain,retryDelayMs});
 }
 if(typeof body?.id!=='string'||!body.id||body.id.length>128){
  throw Object.assign(new Error('provider_response_invalid'),{retryable:true,uncertain:true});
 }
 return body.id;
}
export function notificationBroker(db,{config=notificationMailConfig(),send=sendNotificationMail,permit,clock=Date.now}={}){
 initNotificationMail(db);const active=new Set();
 const account=id=>db.prepare('SELECT id,email,email_verified,deletion_requested_at FROM accounts WHERE id=?').get(id);
 function usable(id){const a=account(id);return a&&!a.deletion_requested_at&&!accountRestriction(db,id)?a:null;}
 async function authorize(jobId,lease){if(permit)return permit(jobId,lease);try{const r=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/internal/notifications/permit',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'auth-notification-broker',scope:'notification-permit'})},body:JSON.stringify({jobId,lease}),signal:AbortSignal.timeout(2000)});if(!r.ok)throw Error();return await r.json();}catch{throw new DomainError(503,'Notification authority unavailable');}}
 function cleanup(){db.prepare('DELETE FROM notification_mail_payloads WHERE expires_at<=?').run(clock());db.prepare('DELETE FROM notification_mail_receipts WHERE created_at<?').run(clock()-30*86400000);}
 const cleanupTimer=setInterval(()=>{try{cleanup();}catch{}},60000);cleanupTimer.unref();
 const findReceipt=id=>db.prepare('SELECT * FROM notification_mail_receipts WHERE id=?').get(id);
 const outcome=(status,receipt,reason='',retryAt=0)=>({
  status,attempts:receipt?.attempts??0,
  ...(reason?{reason}:{}),
  ...(retryAt?{retryAt}:{}),
  ...(receipt?.status==='sending'&&status==='deferred'?{uncertain:true}:{}),
 });
 const confirmed=receipt=>receipt&&['accepted','preview'].includes(receipt.status);
 function sourceDenial(proof,receipt){
  if(proof?.reason==='quiet_hours')return outcome('deferred',receipt,'quiet_hours');
  if(receipt?.status==='sending')return outcome('failed',receipt,'handoff_unconfirmed');
  return outcome('cancelled',receipt,'permission_changed');
 }
 async function checkedPermit(b){
  try{return await authorize(b.jobId,b.lease);}
  catch{return {allow:false,reason:'authority_unavailable'};}
 }
 function permissionOutcome(proof,receipt){
  if(proof?.reason==='authority_unavailable')return outcome('deferred',receipt,'authority_unavailable');
  return sourceDenial(proof,receipt);
 }
 function prepareReceipt(id,owner,proof,emailHash){
  const subject='An update is waiting in Solace';
  const text='There is an update in your private Solace inbox.\n\nOpen Solace: '+config.origin+'/\n\nNo message text, names, photos or voice recordings are included in this email. Manage optional updates in Notifications. Solace is not an emergency response service.';
  const payload={from:config.from,to:owner.email,subject,text};
  db.exec('BEGIN IMMEDIATE');
  try{
   const created=db.prepare(`INSERT INTO notification_mail_receipts(id,account,category,mode,status,email_hash,created_at,expires_at)
    VALUES(?,?,?,?,'prepared',?,?,?) ON CONFLICT(id) DO NOTHING`)
    .run(id,owner.id,proof.category,config.mode,emailHash,clock(),proof.expiresAt);
   if(created.changes)db.prepare('INSERT INTO notification_mail_payloads VALUES(?,?,?,?)')
    .run(id,owner.id,sealNotification(id,owner.id,payload,config.key),proof.expiresAt);
   db.exec('COMMIT');
  }catch(cause){db.exec('ROLLBACK');throw cause;}
  return findReceipt(id);
 }
 function snapshot(receipt){
  if(!receipt)return outcome('unknown',receipt);
  if(confirmed(receipt))return outcome(receipt.status,receipt);
  if(receipt.status==='failed')return outcome('failed',receipt,receipt.last_error);
  return outcome(receipt.status==='sending'?'unconfirmed':'pending',receipt,receipt.last_error,receipt.retry_at);
 }
 return{dispose(){clearInterval(cleanupTimer);},
 async deliver(b){
  cleanup();
  if(typeof b.jobId!=='string'||!/^[a-f0-9]{32}$/.test(b.jobId)||typeof b.lease!=='string'||!/^[-A-Za-z0-9_]{43}$/.test(b.lease)||
   b.receiptOnly!==undefined&&b.receiptOnly!==true||Object.keys(b).some(k=>!['jobId','lease','receiptOnly'].includes(k))){
   throw new DomainError(400,'A current delivery lease is required');
  }
  let receipt=findReceipt(b.jobId);
  if(b.receiptOnly)return snapshot(receipt);
  if(confirmed(receipt)||receipt?.status==='failed')return snapshot(receipt);
  if(active.has(b.jobId))return outcome('deferred',receipt,'delivery_busy');
  if(!config.ready)return receipt?.status==='sending'?outcome('deferred',receipt,'delivery_not_configured'):outcome('blocked',receipt,'delivery_not_configured');
  active.add(b.jobId);
  try{
   const proof=await checkedPermit(b);
   if(!proof?.allow)return permissionOutcome(proof,receipt);
   if(proof.jobId!==b.jobId||!['messages','connections','support','safety'].includes(proof.category)||typeof proof.account!=='string'||
    proof.account.length>128||!Number.isSafeInteger(proof.expiresAt)||proof.expiresAt<=clock()||proof.expiresAt>clock()+notificationTTL){
    return outcome('deferred',receipt,'authority_unavailable');
   }
   let owner=usable(proof.account);
   if(!owner)return receipt?.status==='sending'?outcome('failed',receipt,'handoff_unconfirmed'):outcome('cancelled',receipt,'account_unavailable');
   if(!owner.email_verified)return receipt?.status==='sending'?outcome('failed',receipt,'handoff_unconfirmed'):outcome('blocked',receipt,'email_unconfirmed');
   const emailHash=createHash('sha256').update(owner.email).digest('hex');
   receipt??=prepareReceipt(b.jobId,owner,proof,emailHash);
   if(receipt.account!==owner.id||receipt.category!==proof.category||receipt.email_hash!==emailHash){
    return outcome('failed',receipt,receipt.status==='sending'?'handoff_unconfirmed':'destination_changed');
   }
   if(receipt.mode!==config.mode)return outcome('failed',receipt,receipt.status==='sending'?'handoff_unconfirmed':'delivery_mode_changed');
   if(confirmed(receipt)||receipt.status==='failed')return snapshot(receipt);
   if(receipt.expires_at<=clock()||receipt.attempts>=notificationAttemptLimit){
    return outcome('failed',receipt,receipt.status==='sending'?'handoff_unconfirmed':'attempt_limit');
   }
   if(receipt.retry_at>clock())return outcome('deferred',receipt,'provider_backoff',receipt.retry_at);
   const stored=db.prepare('SELECT * FROM notification_mail_payloads WHERE id=? AND account=?').get(b.jobId,owner.id);
   let payload;
   try{payload=openNotification(stored,config.key);}
   catch{return outcome('failed',receipt,receipt.status==='sending'?'handoff_unconfirmed':'payload_integrity');}
   const final=await checkedPermit(b);
   if(!final?.allow)return permissionOutcome(final,receipt);
   owner=usable(proof.account);
   if(final.jobId!==b.jobId||final.account!==proof.account||final.category!==proof.category||final.expiresAt!==receipt.expires_at||
    final.expiresAt<=clock()||!owner||!owner.email_verified||createHash('sha256').update(owner.email).digest('hex')!==emailHash){
    return sourceDenial(null,receipt);
   }
   const previouslyUncertain=receipt.status==='sending';
   // The compare-and-set fences stale broker requests. A previous uncertain send may retry with the same payload and key.
   const started=db.prepare(`UPDATE notification_mail_receipts
    SET status=?,attempts=attempts+1,retry_at=0,last_error=''
    WHERE id=? AND account=? AND status=? AND attempts=? AND expires_at>?`)
    .run(config.mode==='local'?'preview':'sending',b.jobId,owner.id,receipt.status,receipt.attempts,clock());
   if(!started.changes)return outcome('deferred',findReceipt(b.jobId),'delivery_busy');
   receipt=findReceipt(b.jobId);
   if(config.mode==='local')return outcome('preview',receipt);

   let providerId;
   try{providerId=await send(payload,config,b.jobId);}
   catch(cause){
    const status=cause?.retryable===false?'failed':'retry';
    const uncertain=previouslyUncertain||status==='retry'&&cause?.uncertain!==false;
    const reason=status==='failed'&&uncertain?'handoff_unconfirmed':
     /^[a-z_0-9]{1,60}$/.test(cause?.message??'')?cause.message:'provider_unavailable';
    const retryAt=status==='retry'?clock()+Math.min(notificationTTL,Math.max(60000*2**(receipt.attempts-1),cause?.retryDelayMs||0)):0;
    db.prepare(`UPDATE notification_mail_receipts SET status=?,last_error=?,retry_at=?
     WHERE id=? AND attempts=? AND status='sending'`).run(uncertain&&status==='retry'?'sending':status,reason,retryAt,b.jobId,receipt.attempts);
    return {...outcome(status,receipt,reason,retryAt),...(uncertain?{uncertain:true}:{})};
   }
   db.exec('BEGIN IMMEDIATE');
   try{
    const saved=db.prepare(`UPDATE notification_mail_receipts SET status='accepted',provider_id=?,last_error='',retry_at=0
     WHERE id=? AND attempts=? AND status='sending'`).run(providerId,b.jobId,receipt.attempts);
    if(saved.changes)db.prepare('DELETE FROM notification_mail_payloads WHERE id=?').run(b.jobId);
    db.exec('COMMIT');
   }catch(cause){db.exec('ROLLBACK');throw cause;}
   return outcome('accepted',receipt);
  }finally{active.delete(b.jobId);}
 },
 async internal(req,a){if(a.sub!=='notification-worker'||a.scope!=='notification-delivery'||req.method!=='POST')throw new DomainError(403,'Scoped notification worker required');return this.deliver(await json(req));},
 route(req,url,a){cleanup();if(url.pathname==='/notification-delivery'&&req.method==='GET')return{mode:config.mode,configured:config.ready,verifiedEmail:Boolean(account(a.sub)?.email_verified),liveEnabled:config.ready&&config.mode==='resend'};const m=url.pathname.match(/^\/notification-delivery\/([a-f0-9]{32})\/preview$/);if(m&&req.method==='GET'){const receipt=db.prepare("SELECT * FROM notification_mail_receipts WHERE id=? AND account=? AND status='preview' AND mode='local' AND expires_at>?").get(m[1],a.sub,clock()),row=receipt&&db.prepare('SELECT * FROM notification_mail_payloads WHERE id=? AND account=?').get(m[1],a.sub);if(!row)throw new DomainError(404,'Preview unavailable');try{return{...notificationPreview(openNotification(row,config.key)),expiresAt:receipt.expires_at};}catch{throw new DomainError(503,'Preview integrity could not be confirmed');}}throw new DomainError(404,'Notification delivery route not found');}
 };
}

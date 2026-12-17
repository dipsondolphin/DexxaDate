import {randomUUID,randomBytes,createHash,createCipheriv,createDecipheriv} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {json,binary,sign} from './runtime.mjs';
import {initBilling} from './billing-store.mjs';
import {billingReconciliation} from './billing-reconciliation.mjs';
import {billingConfig,billingCapabilities,billingNoticeVersion,addPaidPeriod,safeCheckoutUrl} from './billing-domain.mjs';
import {billingAdapters,billingWebhook} from './billing-providers.mjs';
import {initErasureFence} from './erasure-fence.mjs';

const digest=v=>createHash('sha256').update(v).digest('hex'),uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v),iso=()=>new Date().toISOString();
export function billingService(db,{config=billingConfig(),adapters=billingAdapters(config)}={}){
 initBilling(db);initErasureFence(db,'membership');
 function tx(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
 function audit(account,order,actor,event,note=''){db.prepare('INSERT INTO billing_audit(account,order_id,actor,event,note,created_at) VALUES(?,?,?,?,?,?)').run(account,order,actor,event,note,iso());}
 const reconciliation=billingReconciliation(db,{audit});
 function notice(account,title,body){db.prepare('INSERT INTO billing_notices(account,title,body,created_at) VALUES(?,?,?,?)').run(account,title,body,iso());}
 function order(id,account){const o=db.prepare('SELECT * FROM billing_orders WHERE id=?'+(account?' AND account=?':'')).get(...[id,...(account?[account]:[])]);if(!o)throw new DomainError(404,'Billing order not found');return o;}
 function view(o){return{id:o.id,provider:o.provider,mode:o.mode,billingMode:o.billing_mode,plan:o.plan,cycle:o.cycle,amount:o.amount,currency:o.currency,status:o.status,version:o.version,createdAt:o.created_at,expiresAt:o.expires_at,riskState:o.risk_state,canContinue:o.status==='awaiting_payment'&&!o.risk_state&&o.expires_at>Date.now()&&Boolean(o.launch_envelope)};}
 function subView(s){return{id:s.id,provider:s.provider,mode:s.mode,status:s.status,cancelAtEnd:Boolean(s.cancel_at_end),cancelRequested:Boolean(s.cancel_requested),periodEnd:s.period_end,version:s.version,createdAt:s.created_at};}
 function encrypt(url,id){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',Buffer.from(config.encryptionKey,'hex'),iv);c.setAAD(Buffer.from('billing-link|'+id));return Buffer.concat([iv,c.update(url,'utf8'),c.final(),c.getAuthTag()]);}
 function decrypt(payload,id){try{const b=Buffer.from(payload),d=createDecipheriv('aes-256-gcm',Buffer.from(config.encryptionKey,'hex'),b.subarray(0,12));d.setAAD(Buffer.from('billing-link|'+id));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]).toString();}catch{throw new DomainError(503,'Checkout link is temporarily unavailable');}}
 async function authority(account,proof){
  try{const r=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/billing/'+(proof?'proof':'customer'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'membership-service',scope:proof?'billing-proof':'billing-customer',account})},body:JSON.stringify(proof||{}),signal:AbortSignal.timeout(1500)});const result=await r.json();if(!r.ok)throw new DomainError(r.status,result.error||'Billing authorization unavailable');return result;}catch(e){throw e.status?e:new DomainError(503,'Billing authorization unavailable');}
 }
 function enqueue(o,kind,reference){
  const old=db.prepare('SELECT * FROM billing_jobs WHERE provider=? AND kind=? AND reference=?').get(o.provider,kind,reference);
  if(old){if(old.status!=='running')db.prepare("UPDATE billing_jobs SET status='queued',attempts=0,next_attempt=0,error='',updated_at=? WHERE id=?").run(iso(),old.id);return old.id;}
  const id=randomUUID();db.prepare('INSERT INTO billing_jobs(id,account,order_id,provider,kind,reference,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(id,o.account,o.id,o.provider,kind,reference,iso(),iso());return id;
 }
 function rebuild(account){
  if(account.startsWith('erased-'))return;
  const rows=db.prepare("SELECT p.* FROM billing_periods p JOIN billing_orders o ON o.id=p.order_id WHERE p.account=? AND p.mode='live' AND p.status='paid' AND o.risk_state='' AND p.ends_at>? ORDER BY p.starts_at,p.ends_at").all(account,Date.now());
  let end=Date.now(),plan='';for(const p of rows){if(p.starts_at>end)continue;if(plan&&p.plan!==plan)continue;plan=p.plan;end=Math.max(end,p.ends_at);}
  if(plan)db.prepare("INSERT INTO memberships VALUES(?,?,'active',?) ON CONFLICT(account) DO UPDATE SET plan=excluded.plan,status='active',expires_at=excluded.expires_at").run(account,plan,new Date(end).toISOString());
  else if(db.prepare("SELECT 1 FROM billing_periods WHERE account=? AND mode='live'").get(account))db.prepare("UPDATE memberships SET status='expired' WHERE account=?").run(account);
 }
 const receiptProjection=`p.id,p.order_id,p.provider,p.mode,p.plan,p.amount,p.currency,p.starts_at,p.ends_at,
  CASE WHEN p.status='paid' AND o.risk_state<>'' THEN 'review' ELSE p.status END AS status,p.paid_at`;
 const receiptSource='FROM billing_periods p JOIN billing_orders o ON o.id=p.order_id AND o.account=p.account WHERE p.account=?';
 function receiptPage(account,before=null){
  if(before!==null&&!/^[1-9]\d{0,14}$/.test(before))throw new DomainError(400,'Invalid payment history cursor');
  const rows=db.prepare(`SELECT p.rowid AS cursor,${receiptProjection} ${receiptSource} AND p.rowid<? ORDER BY p.rowid DESC LIMIT 21`)
   .all(account,before===null?Number.MAX_SAFE_INTEGER:Number(before));
  return{items:rows.slice(0,20).map(({cursor,...receipt})=>receipt),nextCursor:rows.length>20?String(rows[19].cursor):null};
 }
 function receipt(account,id){
  const item=db.prepare(`SELECT ${receiptProjection} ${receiptSource} AND p.id=?`).get(account,id);
  if(!item)throw new DomainError(404,'Payment record not found');return item;
 }
 function snapshot(account){const history=receiptPage(account);return{...billingCapabilities(config),orders:db.prepare('SELECT * FROM billing_orders WHERE account=? ORDER BY rowid DESC LIMIT 10').all(account).map(view),subscriptions:db.prepare('SELECT * FROM billing_subscriptions WHERE account=? ORDER BY rowid DESC LIMIT 10').all(account).map(subView),receipts:history.items,receiptCursor:history.nextCursor,notices:db.prepare('SELECT title,body,created_at FROM billing_notices WHERE account=? ORDER BY id DESC LIMIT 10').all(account),workerReady:Boolean(db.prepare('SELECT 1 FROM billing_worker_health WHERE last_seen_at>?').get(new Date(Date.now()-90000).toISOString()))};}
 function attachSub(o,s){
  const old=db.prepare('SELECT * FROM billing_subscriptions WHERE provider=? AND provider_ref=?').get(o.provider,s.id);if(old&&old.account!==o.account)throw new DomainError(409,'Subscription owner mismatch');
  db.prepare('INSERT INTO billing_subscriptions(id,account,order_id,provider,mode,provider_ref,customer_ref,status,cancel_at_end,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,provider_ref) DO UPDATE SET status=excluded.status,cancel_at_end=excluded.cancel_at_end,updated_at=excluded.updated_at').run(old?.id||randomUUID(),o.account,o.id,o.provider,o.mode,s.id,s.customer,s.status,Number(Boolean(s.cancel_at_period_end)),iso(),iso());db.prepare('UPDATE billing_orders SET subscription_ref=?,provider_customer=? WHERE id=?').run(s.id,s.customer,o.id);
 }
 function stopRenewal(o,immediate=false){
  for(const sub of db.prepare("SELECT * FROM billing_subscriptions WHERE order_id=? AND status<>'canceled'").all(o.id)){
   if(!immediate&&sub.cancel_at_end&&!sub.cancel_requested)continue;
   db.prepare('UPDATE billing_subscriptions SET cancel_requested=1,cancel_immediate=max(cancel_immediate,?),version=version+1 WHERE id=?').run(Number(immediate),sub.id);enqueue(o,'cancel',sub.id);
  }
 }
 function fulfill(o,v,active){
  if(v.subscription)attachSub(o,v.subscription);
  const customer=v.subscription?.customer||o.provider_customer;
  if(db.prepare("SELECT 1 FROM billing_risk_signals WHERE provider=? AND mode=? AND ((reference_type='payment' AND reference=?) OR (reference_type='customer' AND reference=? AND reference<>'')) LIMIT 1").get(o.provider,o.mode,v.payment||'',customer||'')){db.prepare("UPDATE billing_orders SET risk_state='financial_review' WHERE id=?").run(o.id);o={...o,risk_state:'financial_review'};}
  if(v.subscription&&(!active||o.status==='closed'||o.risk_state||v.review))stopRenewal(o,!active||o.status==='closed');if(!v.paid)return false;
  if(!Number.isFinite(v.paidAt)||v.paidAt>Date.now()+300000||v.paidAt<Date.parse(o.created_at)-300000)throw new DomainError(409,'Invalid payment date');
  const prior=db.prepare('SELECT * FROM billing_periods WHERE provider=? AND provider_ref=?').get(o.provider,v.payment);
  if(prior){if(prior.order_id!==o.id)throw new DomainError(409,'Payment already belongs to another order');if(v.refunded)db.prepare("UPDATE billing_periods SET status='refunded' WHERE id=?").run(prior.id);if(v.review)db.prepare("UPDATE billing_orders SET risk_state='dispute_review' WHERE id=?").run(o.id);rebuild(o.account);return false;}
  let start=v.start,end=v.end;if(o.billing_mode==='prepaid'){const previous=db.prepare("SELECT max(ends_at) AS e FROM billing_periods WHERE account=? AND mode=? AND plan=? AND status='paid'").get(o.account,o.mode,o.plan).e;start=Math.max(v.paidAt,previous||0);end=addPaidPeriod(start,o.cycle);}
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end>Date.now()+740*86400000)throw new DomainError(409,'Paid coverage needs review');
  const held=!active||o.status==='closed'||o.risk_state||v.review;
  db.prepare('INSERT INTO billing_periods VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),o.account,o.id,o.provider,o.mode,v.payment,o.plan,o.amount,'USD',start,end,v.refunded?'refunded':held?'review':'paid',new Date(v.paidAt).toISOString());
  db.prepare("UPDATE billing_orders SET status=?,provider_payment=?,launch_envelope=NULL,version=version+1,updated_at=? WHERE id=?").run(held?'needs_review':o.mode==='live'?'paid':'test_paid',v.payment,iso(),o.id);
  if(v.review)db.prepare("UPDATE billing_orders SET risk_state='dispute_review' WHERE id=?").run(o.id);
  if(v.subscription)db.prepare('UPDATE billing_subscriptions SET period_end=max(period_end,?),version=version+1 WHERE provider=? AND provider_ref=?').run(end,o.provider,v.subscription.id);
  if(active)rebuild(o.account);notice(o.account,o.mode==='live'?'Payment confirmed':'Test payment confirmed',o.mode==='live'?(held?'Your payment is recorded for billing review.':'Your paid period has been recorded. Open Membership for your current access.'):'Test payments never grant a paid membership.');audit(o.account,o.id,'worker','payment.recorded',o.mode);return true;
 }
 async function runOne(){
  const job=tx(()=>{
   db.prepare('INSERT INTO billing_worker_health VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at').run(iso());
   for(const {account} of db.prepare("SELECT DISTINCT account FROM billing_periods WHERE mode='live' AND account NOT LIKE 'erased-%'").all())rebuild(account);
   for(const sub of db.prepare("SELECT * FROM billing_subscriptions WHERE status<>'canceled' AND next_check<=?").all(Date.now())){enqueue(order(sub.order_id),'subscription',sub.provider_ref);db.prepare('UPDATE billing_subscriptions SET next_check=? WHERE id=?').run(Date.now()+900000,sub.id);}
   const ready=Object.entries(config.providers).filter(([,c])=>c.ready).map(([p])=>p);if(!ready.length)return null;
   const j=db.prepare("SELECT j.* FROM billing_jobs j JOIN billing_orders o ON o.id=j.order_id WHERE j.provider IN ("+ready.map(()=>'?').join(',')+") AND o.mode=? AND ((j.status IN ('queued','retry') AND j.next_attempt<=?) OR(j.status='running' AND j.lease_until<=?)) ORDER BY CASE WHEN j.kind='cancel' THEN 0 ELSE 1 END,j.next_attempt,j.created_at LIMIT 1").get(...ready,config.mode,Date.now(),Date.now());if(!j)return null;
   if(!config.providers[j.provider]?.ready||order(j.order_id).mode!==config.mode)return null;const lease=randomUUID();db.prepare("UPDATE billing_jobs SET status='running',lease=?,lease_until=? WHERE id=?").run(lease,Date.now()+90000,j.id);return{...j,lease};
  });if(!job)return{processed:false};
  const leased=()=>db.prepare("SELECT 1 FROM billing_jobs WHERE id=? AND lease=? AND status='running' AND lease_until>?").get(job.id,job.lease,Date.now());
  try{
   let o=order(job.order_id);const member=await authority(o.account),active=member.exists&&member.active;
   let result=null,remote=null,afterCreate=null,closedSub=null;
   if(job.kind==='create'){
    if(!active||member.authVersion!==o.credential_version||o.status==='closed'||o.expires_at<=Date.now())return tx(()=>{if(!leased())return{processed:false};db.prepare("UPDATE billing_orders SET status='closed',launch_envelope=NULL,version=version+1 WHERE id=?").run(o.id);db.prepare("UPDATE billing_jobs SET status='done',lease=NULL,lease_until=0 WHERE id=?").run(job.id);return{processed:true,status:'closed'};});
    if(Date.now()-Date.parse(o.created_at)>23*3600000)throw new DomainError(409,'Checkout creation requires provider reconciliation');remote=await adapters.create(o,member.email);afterCreate=await authority(o.account);
   }else if(job.kind==='cancel'){
    const s=db.prepare('SELECT * FROM billing_subscriptions WHERE id=? AND account=?').get(job.reference,o.account);if(!s)throw new DomainError(409,'Subscription not found');remote=await adapters.cancel(o,s.provider_ref,Boolean(s.cancel_immediate));
   }else if(job.kind==='subscription'){remote=await adapters.subscription(o);if((!active||o.status==='closed'||o.risk_state)&&remote.status!=='canceled')remote=await adapters.cancel(o,remote.id,Boolean(member.deletionPending)||o.status==='closed');}
   else if(job.kind==='close'){if(o.provider==='stripe'&&o.provider_checkout){remote=await adapters.expire(o);if(remote.subscription){const ref=typeof remote.subscription==='string'?remote.subscription:remote.subscription.id;closedSub=await adapters.subscription(o,ref);}}}
   else result=await adapters.verify(o,job.kind==='invoice'?job.reference:o.provider==='stripe'&&o.billing_mode==='recurring'?'':o.provider_payment);
   return tx(()=>{
    if(!leased())return{processed:false,status:'lease_lost'};o=order(o.id);
    if(job.kind==='create'){
     const allowed=o.status!=='closed'&&afterCreate?.active&&afterCreate.authVersion===o.credential_version;db.prepare('UPDATE billing_orders SET provider_checkout=?,launch_envelope=?,status=?,version=version+1,updated_at=? WHERE id=?').run(remote.reference,allowed?encrypt(remote.url,o.id):null,allowed?'awaiting_payment':'closed',iso(),o.id);audit(o.account,o.id,'worker','checkout.prepared');enqueue({...o,provider_checkout:remote.reference},allowed?'verify':'close',o.id);
    }else if(job.kind==='cancel'){
     attachSub(o,remote);db.prepare('UPDATE billing_subscriptions SET cancel_requested=0,cancel_immediate=0,version=version+1 WHERE id=?').run(job.reference);notice(o.account,'Renewal cancellation confirmed',remote.status==='canceled'?'Your subscription has been canceled.':'Automatic renewal is off. Your confirmed paid period remains available until it ends.');audit(o.account,o.id,'worker','subscription.cancel_confirmed');
    }else if(job.kind==='subscription'){attachSub(o,remote);if(remote.latest_invoice)enqueue(o,'invoice',typeof remote.latest_invoice==='string'?remote.latest_invoice:remote.latest_invoice.id);if(remote.status==='canceled')db.prepare('UPDATE billing_subscriptions SET cancel_requested=0,cancel_immediate=0 WHERE provider_ref=?').run(remote.id);}
    else if(job.kind==='close'){if(closedSub){attachSub(o,closedSub);const sub=db.prepare('SELECT * FROM billing_subscriptions WHERE provider_ref=?').get(closedSub.id);if((!active||o.status==='closed')&&closedSub.status!=='canceled'){db.prepare('UPDATE billing_subscriptions SET cancel_requested=1,cancel_immediate=1 WHERE id=?').run(sub.id);enqueue(o,'cancel',sub.id);}}db.prepare("UPDATE billing_orders SET status='closed',cleanup_state='confirmed',launch_envelope=NULL,version=version+1 WHERE id=?").run(o.id);}
    else{
     fulfill(o,result,active);
     if(!result.paid&&!result.expired&&o.expires_at>Date.now()&&o.status!=='closed'){db.prepare("UPDATE billing_jobs SET status='queued',next_attempt=?,lease=NULL,lease_until=0,updated_at=? WHERE id=?").run(Date.now()+30000,iso(),job.id);return{processed:true,status:'awaiting_payment'};}
     if(result.expired||!result.paid&&o.expires_at<=Date.now())db.prepare("UPDATE billing_orders SET status='closed',launch_envelope=NULL WHERE id=? AND status NOT IN ('paid','test_paid')").run(o.id);
    }
    db.prepare("UPDATE billing_jobs SET status='done',lease=NULL,lease_until=0,error='',updated_at=? WHERE id=?").run(iso(),job.id);return{processed:true,status:job.kind==='create'?'awaiting_payment':result?.paid?o.mode==='live'?'paid':'test_paid':'done'};
   });
  }catch(e){return tx(()=>{if(!leased())return{processed:false,status:'lease_lost'};const attempts=job.attempts+1,failed=e.status===409||attempts>=5;db.prepare('UPDATE billing_jobs SET status=?,attempts=?,next_attempt=?,error=?,lease=NULL,lease_until=0,updated_at=? WHERE id=?').run(failed?'failed':'retry',attempts,Date.now()+Math.min(300000,2000*2**attempts),e.status===409?'payment_details_need_review':'provider_unavailable',iso(),job.id);if(e.status===409)db.prepare("UPDATE billing_orders SET status='needs_review',launch_envelope=NULL,version=version+1 WHERE id=?").run(job.order_id);return{processed:true,status:failed?'failed':'retry'};});}
 }
 function cancel(account,id,version,actor=account,immediate=false){return tx(()=>{const s=db.prepare('SELECT * FROM billing_subscriptions WHERE id=? AND account=?').get(id,account);if(!s)throw new DomainError(404,'Subscription not found');if(s.status==='canceled'||!immediate&&(s.cancel_requested||s.cancel_at_end))return{status:s.cancel_requested?'cancellation_pending':'renewal_off',duplicate:true};if(s.version!==version)throw new DomainError(409,'Subscription changed. Refresh before canceling');db.prepare('UPDATE billing_subscriptions SET cancel_requested=1,cancel_immediate=?,version=version+1 WHERE id=?').run(Number(immediate),id);enqueue(order(s.order_id),'cancel',s.id);audit(account,s.order_id,actor,'subscription.cancel_requested');return{status:'cancellation_pending'};});}
 async function staff(req,{admin=false}={}){
  try{
   const response=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/staff/billing-context',{
    headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(1200),
   });
   if(response.status===401||response.status===403)throw new DomainError(response.status,'Current billing staff access required');
   if(!response.ok)throw Error();
   const context=await response.json();
   const roles=admin?['global_admin','admin']:['global_admin','admin','support'];
   if(!roles.includes(context.role))throw new DomainError(403,'Current billing staff access required');
  }catch(cause){throw cause.status?cause:new DomainError(503,'Billing staff authorization unavailable');}
 }
 async function staffProof(req,account,body,action,reference){
  await authority(account,{token:req.headers.authorization.replace(/^Bearer /,''),password:body.password,code:body.code,action,reference});
  await staff(req,{admin:true});
 }
 return{
  capabilities:()=>billingCapabilities(config),runOne,
  async beforeErase(account){
   const busy=db.prepare("SELECT 1 FROM billing_jobs WHERE account=? AND status='running' AND lease_until>?").get(account,Date.now());if(busy)throw new DomainError(503,'billing_shutdown_pending');
   let pending=false;for(const s of db.prepare("SELECT * FROM billing_subscriptions WHERE account=? AND status<>'canceled'").all(account)){pending=true;cancel(account,s.id,s.version,'privacy-worker',true);}
   for(const o of db.prepare("SELECT * FROM billing_orders WHERE account=? AND ((provider='stripe' AND provider_checkout<>'' AND cleanup_state<>'confirmed') OR status IN ('preparing','awaiting_payment'))").all(account)){
    if(o.provider==='stripe'&&o.provider_checkout){pending=true;tx(()=>enqueue(o,'close',o.id));}
    else db.prepare("UPDATE billing_orders SET status='closed',launch_envelope=NULL WHERE id=?").run(o.id);
   }
   if(pending)throw new DomainError(503,'billing_shutdown_pending');
  },
  async webhook(req,provider){
   const raw=await binary(req,65536),e=billingWebhook(provider,raw,req.headers,config),d=e.data,negative=/refund|dispute|chargeback/i.test(e.type);
   const old=db.prepare('SELECT body_hash FROM billing_events WHERE provider=? AND event_key=?').get(provider,config.mode+':'+e.key);if(old){if(old.body_hash!==e.hash)throw new DomainError(409,'Webhook event changed');return{received:true,duplicate:true};}
   let context=null;if(provider==='stripe'&&negative){const charge=typeof d.charge==='string'?d.charge:d.charge?.id||(/^ch_/.test(d.id||'')?d.id:'');if(charge)context=await adapters.chargeContext(charge);}
   return tx(()=>{
    const previous=db.prepare('SELECT body_hash FROM billing_events WHERE provider=? AND event_key=?').get(provider,config.mode+':'+e.key);if(previous){if(previous.body_hash!==e.hash)throw new DomainError(409,'Webhook event changed');return{received:true,duplicate:true};}
    let o=null,kind='verify',reference='';
    if(provider==='stripe'){
     if(e.type.startsWith('checkout.session.'))o=db.prepare("SELECT * FROM billing_orders WHERE provider=? AND provider_checkout=? AND provider_checkout<>''").get(provider,d.id);
     else if(e.type.startsWith('invoice.')){const sub=d.parent?.subscription_details?.subscription;o=db.prepare("SELECT * FROM billing_orders WHERE provider=? AND subscription_ref=? AND subscription_ref<>''").get(provider,sub||'')||db.prepare('SELECT * FROM billing_orders WHERE id=? AND provider=?').get(d.parent?.subscription_details?.metadata?.solace_order||'',provider);kind='invoice';reference=d.id;}
     else if(e.type.startsWith('customer.subscription.')){o=db.prepare("SELECT * FROM billing_orders WHERE provider=? AND subscription_ref=? AND subscription_ref<>''").get(provider,d.id)||db.prepare('SELECT * FROM billing_orders WHERE id=? AND provider=?').get(d.metadata?.solace_order||'',provider);kind='subscription';reference=d.id;}
     else if(e.type.startsWith('charge.')||e.type.startsWith('refund.'))o=db.prepare("SELECT * FROM billing_orders WHERE provider=? AND provider_payment=? AND provider_payment<>''").get(provider,d.payment_intent||'')||db.prepare("SELECT * FROM billing_orders WHERE provider=? AND provider_customer=? AND provider_customer<>'' ORDER BY rowid DESC LIMIT 1").get(provider,d.customer||'');
    }else{o=db.prepare('SELECT * FROM billing_orders WHERE provider=? AND id=?').get(provider,d.reference||d.tx_ref||d.transaction?.reference||'')||db.prepare("SELECT * FROM billing_orders WHERE provider=? AND provider_payment=? AND provider_payment<>''").get(provider,String(/refund|dispute|chargeback/i.test(e.type)?d.transaction?.id||d.transaction_id||d.transaction||'':d.id||''));if(provider==='flutterwave'&&!/refund|dispute|chargeback/i.test(e.type)&&/^\d{1,18}$/.test(String(d.id||''))&&o)db.prepare('UPDATE billing_orders SET provider_payment=? WHERE id=?').run(String(d.id),o.id);}
    if(context){const bound=db.prepare('SELECT * FROM billing_orders WHERE provider=? AND id=? AND owner_hash=?').get(provider,context.order,context.ownerHash);o=o||bound||db.prepare("SELECT * FROM billing_orders WHERE provider=? AND provider_payment=? AND provider_payment<>''").get(provider,context.payment)||db.prepare("SELECT * FROM billing_orders WHERE provider=? AND provider_customer=? AND provider_customer<>'' ORDER BY rowid DESC LIMIT 1").get(provider,context.customer);}
    if(o&&o.mode!==config.mode)throw new DomainError(400,'Billing mode mismatch');
    if(negative){const payment=context?.payment||String(provider==='stripe'?d.payment_intent||'':d.transaction?.id||d.transaction_id||d.transaction||''),customer=context?.customer||'';for(const [type,reference] of [['payment',payment],['customer',customer]])if(reference&&reference.length<=200)db.prepare('INSERT OR IGNORE INTO billing_risk_signals VALUES(?,?,?,?,?,?)').run(provider,config.mode,e.key,type,reference,iso());}
    if(!o){if(negative){db.prepare('INSERT INTO billing_events VALUES(?,?,?,?,?)').run(provider,config.mode+':'+e.key,e.hash,'',iso());return{received:true,unmatched:true};}return{received:true,ignored:true};}
    db.prepare('INSERT INTO billing_events VALUES(?,?,?,?,?)').run(provider,config.mode+':'+e.key,e.hash,o.id,iso());
    if(/refund|dispute|chargeback/i.test(e.type)){db.prepare("UPDATE billing_orders SET risk_state='financial_review',version=version+1 WHERE id=?").run(o.id);rebuild(o.account);stopRenewal(o);notice(o.account,'Billing review in progress','A refund or dispute notice requires billing review. Free safety and account controls remain available.');audit(o.account,o.id,'webhook','payment.financial_review');}
    else enqueue(order(o.id),kind,reference||o.id);
    return{received:true};
   });
  },
  async internal(req,url,a){
   if(url.pathname==='/internal/billing/run'&&req.method==='POST'&&a.scope==='billing-worker'&&a.sub==='billing-worker'){await json(req);return runOne();}
   if(a.scope==='privacy-billing'&&a.sub==='auth-service'&&typeof a.account==='string'){
    if(url.pathname==='/internal/billing/privacy'&&req.method==='GET'&&a.action==='read')return snapshot(a.account);
    if(url.pathname==='/internal/billing/privacy/receipts'&&req.method==='GET'&&a.action==='read')return receiptPage(a.account,url.searchParams.get('before'));
    const record=url.pathname.match(/^\/internal\/billing\/privacy\/receipts\/([a-f0-9-]{36})$/);
    if(record&&req.method==='GET'&&a.action==='read')return receipt(a.account,record[1]);
    if(url.pathname==='/internal/billing/shutdown'&&req.method==='POST'&&a.action==='shutdown'){await json(req);for(const sub of db.prepare("SELECT * FROM billing_subscriptions WHERE account=? AND status<>'canceled'").all(a.account))cancel(a.account,sub.id,sub.version,'privacy-service',true);for(const o of db.prepare("SELECT * FROM billing_orders WHERE account=? AND status IN ('preparing','awaiting_payment')").all(a.account))tx(()=>{db.prepare("UPDATE billing_orders SET status='closed',launch_envelope=NULL WHERE id=?").run(o.id);if(o.provider==='stripe'&&o.provider_checkout)enqueue(o,'close',o.id);});return{status:'billing_shutdown_queued'};}
    const match=url.pathname.match(/^\/internal\/billing\/privacy\/([a-f0-9-]{36})\/cancel$/);if(match&&req.method==='POST'&&a.action==='cancel'){const b=await json(req);return cancel(a.account,match[1],b.version,'privacy-service');}
   }
   throw new DomainError(403,'Scoped billing worker or privacy access required');
  },
  async route(req,url,a){
   if(a.scope)throw new DomainError(403,'Account billing session required');const p=url.pathname;
   if(p==='/billing'&&req.method==='GET')return snapshot(a.sub);
   if(p==='/billing/receipts'&&req.method==='GET')return receiptPage(a.sub,url.searchParams.get('before'));
   const record=p.match(/^\/billing\/receipts\/([a-f0-9-]{36})$/);
   if(record&&req.method==='GET')return receipt(a.sub,record[1]);
   if(p==='/billing/orders'&&req.method==='POST'){
    const b=await json(req);if(!uuid(b.quoteId)||!uuid(b.clientId)||!['prepaid','recurring'].includes(b.billingMode)||b.consent!==true||b.noticeVersion!==billingNoticeVersion)throw new DomainError(400,'Choose a quote, billing mode and current billing consent');
    const q=db.prepare('SELECT * FROM checkout_intents WHERE id=? AND account=?').get(b.quoteId,a.sub);if(!q)throw new DomainError(404,'Quote not found');
    const hash=digest(JSON.stringify([q.id,b.billingMode,b.noticeVersion]));
    const existingCheckout=()=>{
     const previous=db.prepare('SELECT * FROM billing_orders WHERE account=? AND client_id=?').get(a.sub,b.clientId);
     if(previous){if(previous.request_hash!==hash)throw new DomainError(409,'Request ID belongs to another checkout');return{...view(previous),duplicate:true};}
     if(db.prepare("SELECT 1 FROM billing_orders WHERE account=? AND quote_id=? AND quote_id<>''").get(a.sub,q.id))throw new DomainError(409,'This quote already has a checkout. Open Billing & receipts or prepare a new quote.');
     return null;
    };
    const existing=existingCheckout();if(existing)return existing;
    if(!config.providers[q.provider]?.ready)throw new DomainError(503,'Payment provider is not activated');if(!config.countries.includes(q.display_country))throw new DomainError(403,'Checkout is not activated for this country');if(b.billingMode==='recurring'&&!config.providers[q.provider].recurring)throw new DomainError(400,'Automatic renewal is not available for this provider');
    const proof=await authority(a.sub,{token:req.headers.authorization.replace(/^Bearer /,''),password:b.password,code:b.code,action:'checkout',reference:q.id});
    return tx(()=>{
     const previous=existingCheckout();if(previous)return previous;
     if(!Number.isFinite(Date.parse(q.expires_at))||Date.parse(q.expires_at)<=Date.now())throw new DomainError(409,'Quote expired. Prepare a new quote');if(db.prepare("SELECT 1 FROM billing_orders WHERE account=? AND status IN ('preparing','awaiting_payment')").get(a.sub))throw new DomainError(409,'Complete or close your existing checkout first');
     if(db.prepare("SELECT 1 FROM billing_subscriptions WHERE account=? AND status<>'canceled'").get(a.sub))throw new DomainError(409,'Manage your existing subscription before starting another');
     const membership=db.prepare("SELECT * FROM memberships WHERE account=? AND status='active' AND expires_at>?").get(a.sub,iso());if(membership&&(membership.plan!==q.plan||b.billingMode==='recurring'))throw new DomainError(409,'Your current paid plan must end before switching plan or starting automatic renewal');
     if(membership&&addPaidPeriod(Date.parse(membership.expires_at),q.cycle)>Date.now()+740*86400000)throw new DomainError(409,'This purchase exceeds the maximum advance paid period');
     const id=randomUUID(),at=iso();db.prepare('INSERT INTO billing_orders(id,account,owner_hash,quote_id,client_id,request_hash,provider,mode,billing_mode,plan,cycle,amount,consent_version,consent_at,credential_version,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,a.sub,digest('billing-owner:'+a.sub),q.id,b.clientId,hash,q.provider,config.mode,b.billingMode,q.plan,q.cycle,q.amount,billingNoticeVersion,at,proof.authVersion,at,at,Date.now()+86400000);const o=order(id);enqueue(o,'create',id);audit(a.sub,id,a.sub,'billing.consent_recorded',b.billingMode);return view(o);
    });
   }
   const action=p.match(/^\/billing\/orders\/([a-f0-9-]{36})\/(continue|refresh|close)$/);
   if(action&&req.method==='POST'){
    await json(req);const o=order(action[1],a.sub);
    if(action[2]==='continue'){if(!view(o).canContinue||!config.providers[o.provider]?.ready||o.mode!==config.mode)throw new DomainError(409,'Checkout link is unavailable. Refresh its status');return{url:safeCheckoutUrl(o.provider,decrypt(o.launch_envelope,o.id),config.mode)};}
    if(action[2]==='refresh'){tx(()=>enqueue(o,'verify',o.id));return view(o);}
    if(!['preparing','awaiting_payment'].includes(o.status))throw new DomainError(409,'This checkout cannot be closed');tx(()=>{db.prepare("UPDATE billing_orders SET status='closed',launch_envelope=NULL,version=version+1 WHERE id=?").run(o.id);if(o.provider==='stripe'&&o.provider_checkout)enqueue(o,'close',o.id);audit(a.sub,o.id,a.sub,'checkout.closed');});return{status:'closed'};
   }
   const stop=p.match(/^\/billing\/subscriptions\/([a-f0-9-]{36})\/cancel$/);
   if(stop&&req.method==='POST'){const b=await json(req);await authority(a.sub,{token:req.headers.authorization.replace(/^Bearer /,''),password:b.password,code:b.code,action:'cancel',reference:stop[1]});return cancel(a.sub,stop[1],b.version);}
   if(p==='/billing/staff/orders'&&req.method==='GET'){
    await staff(req);
    return reconciliation.orders(url.searchParams);
   }
   const reviewedOrder=p.match(/^\/billing\/staff\/orders\/([^/]+)$/);
   if(reviewedOrder&&req.method==='GET'){
    await staff(req);
    return tx(()=>reconciliation.detail(reviewedOrder[1],a.sub));
   }
   if(p==='/billing/staff/export'&&req.method==='POST'){
    await staff(req,{admin:true});
    const {password,code,...filters}=await json(req);
    const criteria=reconciliation.exportCriteria(filters);
    await staffProof(req,a.sub,{password,code},'staff_export','payment_records');
    return tx(()=>reconciliation.paymentExport(criteria,a.sub));
   }
   if(p==='/billing/staff'&&req.method==='GET'){
    await staff(req);const before=url.searchParams.get('before');if(before!==null&&!/^[1-9]\d{0,14}$/.test(before))throw new DomainError(400,'Invalid billing cursor');const rows=db.prepare("SELECT j.rowid AS cursor,j.id,j.account,j.order_id,j.provider,j.kind,j.status,j.attempts,j.error,j.created_at,j.updated_at,o.risk_state AS riskState,o.status AS orderStatus FROM billing_jobs j JOIN billing_orders o ON o.id=j.order_id WHERE j.rowid<? ORDER BY j.rowid DESC LIMIT 31").all(before?Number(before):Number.MAX_SAFE_INTEGER);return{items:rows.slice(0,30),nextCursor:rows.length>30?String(rows[29].cursor):null};
   }
   const retry=p.match(/^\/billing\/staff\/jobs\/([a-f0-9-]{36})\/retry$/);
   if(retry&&req.method==='POST'){await staff(req,{admin:true});const b=await json(req);await staffProof(req,a.sub,b,'staff_retry',retry[1]);return tx(()=>{const j=db.prepare('SELECT * FROM billing_jobs WHERE id=?').get(retry[1]);if(!j)throw new DomainError(404,'Billing job not found');if(j.status!=='failed')throw new DomainError(409,'Only failed jobs can be retried');db.prepare("UPDATE billing_jobs SET status='queued',attempts=0,next_attempt=0,error='' WHERE id=?").run(j.id);audit(j.account,j.order_id,a.sub,'billing.staff_retry');return{status:'queued'};});}
   throw new DomainError(404,'Not found');
  }
 };
}

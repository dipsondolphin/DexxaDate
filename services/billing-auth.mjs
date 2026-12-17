import {randomUUID} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {actor,json,sign,verify} from './runtime.mjs';
import {activeSession,authAudit} from './auth-store.mjs';
import {accountRestriction} from './moderation-store.mjs';

export function billingAuth(db,{tx,matches,password,mfa}){
 async function toMembership(path,claims,body){try{const r=await fetch((process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105')+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'auth-service',scope:'privacy-billing',account:claims.sub,action:body===undefined?'read':'cancel',proof:randomUUID(),exp:Math.floor(Date.now()/1000)+60})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(2000)});const result=await r.json();if(!r.ok)throw new DomainError(r.status,result.error||'Billing request unavailable');return result;}catch(e){throw e.status?e:new DomainError(503,'Billing is temporarily unavailable');}}
 return{
  async internal(req,url){
   const service=actor(req),b=await json(req);
   if(service.sub!=='membership-service'||!['billing-customer','billing-proof'].includes(service.scope)||typeof service.account!=='string'||service.account.length>128||!service.account)throw new DomainError(403,'Scoped billing authority required');
   if(url.pathname==='/internal/billing/customer'&&service.scope==='billing-customer'){
    const u=db.prepare('SELECT id,email,email_verified,auth_version,deletion_requested_at FROM accounts WHERE id=?').get(service.account);if(!u)return{exists:false,active:false,account:service.account};const active=!u.deletion_requested_at&&!accountRestriction(db,u.id);return{exists:true,active,emailVerified:Boolean(u.email_verified),account:u.id,email:active?u.email:null,authVersion:u.auth_version,deletionPending:Boolean(u.deletion_requested_at)};
   }
   if(url.pathname!=='/internal/billing/proof'||service.scope!=='billing-proof'||!['checkout','cancel','staff_retry','staff_export'].includes(b.action)||typeof b.reference!=='string'||b.reference.length>128)throw new DomainError(403,'Scoped billing proof required');
   const claims=verify(b.token);if(claims.sub!==service.account)throw new DomainError(403,'Billing owner mismatch');activeSession(db,claims);password(b.password);const u=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,u))throw new DomainError(403,'Current password is incorrect');
   const result=tx(()=>{activeSession(db,claims);const current=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(current.password!==u.password)throw new DomainError(409,'Credentials changed. Sign in again.');const valid=b.action.startsWith('staff_')?mfa.confirmStaffAction(claims.sub,b.code,b.action):mfa.consumeForRecovery(claims.sub,b.code,'billing_'+b.action);if(valid.denied)return valid;authAudit(db,claims.sub,'billing.authorized',b.action);return{account:u.id,...(b.action==='checkout'?{email:u.email}:{}),authVersion:current.auth_version,proof:randomUUID()};});if(result.denied)throw new DomainError(result.denied,result.message);return result;
  },
  async privacy(req,url,claims){
   activeSession(db,claims,{allowPrivacy:true});if(url.pathname==='/privacy/billing'&&req.method==='GET')return toMembership('/internal/billing/privacy',claims);
   if(url.pathname==='/privacy/billing/receipts'&&req.method==='GET'){
    const before=url.searchParams.get('before');
    if(before!==null&&!/^[1-9]\d{0,14}$/.test(before))throw new DomainError(400,'Invalid payment history cursor');
    return toMembership('/internal/billing/privacy/receipts'+(before?'?before='+before:''),claims);
   }
   const record=url.pathname.match(/^\/privacy\/billing\/receipts\/([a-f0-9-]{36})$/);
   if(record&&req.method==='GET')return toMembership('/internal/billing/privacy/receipts/'+record[1],claims);
   const match=url.pathname.match(/^\/privacy\/billing\/([a-f0-9-]{36})\/cancel$/);if(!match||req.method!=='POST')throw new DomainError(404,'Not found');const b=await json(req);password(b.password);const u=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,u))throw new DomainError(403,'Current password is incorrect');
   const result=tx(()=>{activeSession(db,claims,{allowPrivacy:true});if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==u.password)throw new DomainError(409,'Credentials changed. Sign in again.');const valid=mfa.consumeForRecovery(claims.sub,b.code,'privacy_billing_cancel');if(valid.denied)return valid;authAudit(db,claims.sub,'billing.cancel_authorized',match[1]);return{valid:true};});if(result.denied)throw new DomainError(result.denied,result.message);activeSession(db,claims,{allowPrivacy:true});return toMembership('/internal/billing/privacy/'+match[1]+'/cancel',claims,{version:b.version});
  }
 };
}

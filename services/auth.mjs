import {trustedDevices} from './trusted-devices.mjs';
import {notificationBroker} from './notification-broker.mjs';
import {callAuthority} from './call-auth.mjs';
import {accountEmail} from './account-email.mjs';
import {billingAuth} from './billing-auth.mjs';
import {identityService} from './identity.mjs';
import {liveIdentity} from './identity-store.mjs';
import {moderation} from './moderation.mjs';
import {accountRestriction,assertUnrestricted} from './moderation-store.mjs';
import {accountPrivacy} from './account-privacy.mjs';
import {locationPrivacy} from './location-privacy.mjs';
import {networkRiskReview,networkRiskStore} from './network-risk.mjs';
import {erasureCoordinator} from './erasure-coordinator.mjs';
import {exportCoordinator} from './export-coordinator.mjs';
import {mfaService} from './mfa.mjs';
import {loginThrottle} from './login-throttle.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {serve,json,sign,verify,actor,secret} from './runtime.mjs';
import {DomainError,requireAdult} from './domain.mjs';
import {initAuth,createSession,activeSession,authAudit,digest,memberSessionSeconds} from './auth-store.mjs';
const hash=promisify(scrypt),db=new DatabaseSync(process.env.DB_PATH||'auth.sqlite');initAuth(db);
function tx(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
function password(v){if(typeof v!=='string'||v.length<12||v.length>128)throw new DomainError(400,'Password must contain 12–128 characters');return v;}
async function matches(value,user){const candidate=await hash(value,user?.salt||'00000000000000000000000000000000',64);return Boolean(user&&timingSafeEqual(candidate,Buffer.from(user.password,'hex')));}
function issue(user,label,mfaMethod='',req){
 assertUnrestricted(db,user.id);
 if(db.prepare('SELECT deletion_requested_at FROM accounts WHERE id=?').get(user.id)?.deletion_requested_at){
  throw new DomainError(403,'Account deletion is pending. Cancel the request before signing in.');
 }
 const session=createSession(db,user.id,label,mfaMethod);
 const deviceRecognition=req?rememberedBrowsers.onSignIn(req,user.id,user.auth_version,session):undefined;
 return{token:sign({sub:user.id,sid:session.sid,exp:session.exp,gender:user.gender,verified:liveIdentity(db,user.id,user.verified),referralCode:user.referral_code}),expiresIn:memberSessionSeconds,expiresAt:session.exp*1000,deviceRecognition};
}
const notificationMail=notificationBroker(db);
const callStatus=callAuthority(db);
const mfa=mfaService(db,{tx,issue,matches,password});
const rememberedBrowsers=trustedDevices(db,{tx,matches,password,mfa});
const attempts=loginThrottle(db,secret);
const clearLoginAttempts=email=>attempts.clear(attempts.key(email));
const emailActions=accountEmail(db,{tx,password,mfa,matches,onReset:clearLoginAttempts});
const privacy=accountPrivacy(db,{tx,matches,password,mfa});
const networkRisk=networkRiskStore(db);
const location=locationPrivacy(db,{tx,networkRisk});
const exports=exportCoordinator(db,{tx,matches,password,mfa});
const identity=identityService(db,{tx,matches,password,mfa});
const networkReview=networkRiskReview(db,{tx,authorize:async(req,claims)=>(await identity.staff(req,claims)).role});
networkRisk.initCleanup();
const erasure=erasureCoordinator(db,{tx,matches,password,mfa,beforeAuthErase:identity.beforeErase,clearLoginAttempts});
const moderationActions=moderation(db,{tx,matches,password,mfa});
const billingAccess=billingAuth(db,{tx,matches,password,mfa});
async function validateInvite(value){
 if(value===undefined||value==='')return null;
 if(typeof value!=='string')throw new DomainError(400,'Enter a valid invite code');const code=value.trim().toUpperCase();if(!/^[A-Z0-9_-]{10,24}$/.test(code))throw new DomainError(400,'Enter a valid invite code');
 try{const r=await fetch(`${process.env.REFERRAL_URL||'http://127.0.0.1:4104'}/internal/validate/${code}`,{headers:{Authorization:'Bearer '+sign({sub:'auth-service',scope:'auth'})},signal:AbortSignal.timeout(1500)});if(!r.ok)throw new DomainError(r.status===400?400:503,r.status===400?'Invite code not found':'Invite validation temporarily unavailable');return code;}catch(e){if(e.status)throw e;throw new DomainError(503,'Invite validation temporarily unavailable. Try again or register without an invite.');}
}
serve(Number(process.env.PORT||4101),async(req,url)=>{
 const p=url.pathname;
 if(p==='/internal/notification-delivery')return notificationMail.internal(req,actor(req));
 if(p==='/internal/call-status'&&req.method==='POST')return callStatus(req);
 if(['/internal/referral-attributions','/internal/referral-attributions/ack','/internal/referral-eligibility'].includes(p)&&req.method==='POST'){
  const caller=actor(req);
  if(caller.scope!=='referral-attribution'||caller.sub!=='referral-service')throw new DomainError(403,'Scoped referral service required');
  const body=await json(req);
  if(p==='/internal/referral-attributions'){
   if(body.code!==undefined&&(typeof body.code!=='string'||!/^[A-Z0-9_-]{10,24}$/.test(body.code)))throw new DomainError(400,'Invalid invite code');
   return{items:body.code?db.prepare('SELECT id AS account,referral_code AS code FROM accounts WHERE referral_delivered=0 AND referral_code=? AND deletion_requested_at IS NULL ORDER BY rowid LIMIT 12').all(body.code):
    db.prepare('SELECT id AS account,referral_code AS code FROM accounts WHERE referral_delivered=0 AND referral_code IS NOT NULL AND deletion_requested_at IS NULL ORDER BY rowid LIMIT 12').all()};
  }
  if(!Array.isArray(body.accounts)||body.accounts.length<1||body.accounts.length>12||body.accounts.some(id=>typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)))throw new DomainError(400,'Invalid referral accounts');
  if(p==='/internal/referral-attributions/ack')return tx(()=>{
   const delivered=db.prepare('UPDATE accounts SET referral_delivered=1 WHERE id=? AND referral_code IS NOT NULL AND referral_delivered=0');
   for(const id of new Set(body.accounts))delivered.run(id);
   return{ok:true};
  });
  const exists=db.prepare('SELECT 1 FROM accounts WHERE id=? AND deletion_requested_at IS NULL');
  return{eligible:body.accounts.every(id=>exists.get(id)&&!accountRestriction(db,id))};
 }
 if(p==='/internal/referral-reversal-proof'&&req.method==='POST'){
  const service=actor(req);
  if(service.scope!=='referral-reversal'||service.sub!=='referral-service')throw new DomainError(403,'Scoped referral review authority required');
  const body=await json(req),claims=verify(body.token);
  if(claims.sub!==service.account||typeof body.reference!=='string'||!/^[a-f0-9]{32}$/.test(body.reference)){
   throw new DomainError(403,'Referral review proof does not match');
  }
  function requireReviewer(){
   const session=activeSession(db,claims);
   if(!session.mfa_enabled||session.mfa_method!=='totp')throw new DomainError(403,'An authenticator-confirmed session is required');
  }
  requireReviewer();password(body.password);
  const user=db.prepare('SELECT id,password,salt FROM accounts WHERE id=?').get(claims.sub);
  if(!await matches(body.password,user))throw new DomainError(403,'Current password is incorrect');
  const result=tx(()=>{
   requireReviewer();
   if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==user.password){
    throw new DomainError(409,'Credentials changed. Sign in again.');
   }
   const proof=mfa.confirmStaffAction(claims.sub,body.code,'referral_reversal');
   if(!proof.denied)authAudit(db,claims.sub,'referral.reversal_authorized',body.reference);
   return proof;
  });
  if(result.denied)throw new DomainError(result.denied,result.message);
  return{authorized:true};
 }
 if(p.startsWith('/internal/billing/'))return billingAccess.internal(req,url);
 if(p==='/identity/webhook'&&req.method==='POST')return identity.webhook(req);
 if(p.startsWith('/internal/identity/'))return identity.internal(req,url,actor(req));
 if(p.startsWith('/moderation/')&&!p.startsWith('/moderation/staff/'))return moderationActions.publicRoute(req,url);
 if(p.startsWith('/moderation/staff/'))return moderationActions.staffRoute(req,url,actor(req));
 if(p==='/internal/exports/permit')return exports.permit(req,actor(req));
 if(p.startsWith('/internal/exports/'))return exports.internal(req,url,actor(req));
 if(p.startsWith('/internal/privacy/'))return erasure.internalRoute(req,url,actor(req));
 if(p==='/privacy/deletion/cancel'&&req.method==='POST')return privacy.cancel(req);
 if(['/email/capabilities','/email/confirm','/password/forgot','/password/reset'].includes(p))return emailActions.publicRoute(req,url);
 if(['/internal/session','/internal/privacy-session'].includes(p)&&req.method==='POST'){
  const caller=actor(req);if(caller.scope!=='session-check'||caller.sub!=='session-validator')throw new DomainError(403,'Internal session validator required');
  const b=await json(req),claims=verify(b.token),row=activeSession(db,claims,{allowPrivacy:p==='/internal/privacy-session'});
  return{sub:row.account,sid:claims.sid,exp:claims.exp,gender:row.gender,verified:Boolean(row.verified),referralCode:row.referral_code,mfaEnabled:Boolean(row.mfa_enabled),mfaMethod:row.mfa_method};
 }
 if(['/internal/member-status','/internal/relationship-status'].includes(p)&&req.method==='POST'){
  const caller=actor(req);if(!(p==='/internal/member-status'&&caller.scope==='profile-identities'&&caller.sub==='profile-service'||p==='/internal/relationship-status'&&caller.scope==='relationship-status'&&caller.sub==='relationship-service'))throw new DomainError(403,'Scoped identity service required');
  const b=await json(req);if(!Array.isArray(b.ids)||b.ids.length>100||b.ids.some(id=>typeof id!=='string'||!id||id.length>128))throw new DomainError(400,'Invalid identity references');
  return [...new Set(b.ids)].map(id=>db.prepare('SELECT id,gender,verified FROM accounts WHERE id=? AND deletion_requested_at IS NULL').get(id)).filter(r=>r&&!accountRestriction(db,r.id)).map(r=>({...r,verified:liveIdentity(db,r.id,r.verified)}));
 }
 if(p==='/login/mfa'&&req.method==='POST')return mfa.completeLogin(req);
 if(['/register','/login'].includes(p)){
  if(req.method!=='POST')throw new DomainError(405,'Method not allowed');const b=await json(req);
  if(typeof b.email!=='string'||b.email.length>254||!/^\S+@\S+\.\S+$/.test(b.email))throw new DomainError(400,'Valid email required');password(b.password);
  const email=b.email.toLowerCase().trim(),label=b.deviceLabel===undefined?'Web session':b.deviceLabel;if(typeof label!=='string'||!label.trim()||label.length>80)throw new DomainError(400,'Session label must contain 1–80 characters');
  if(p==='/register'){
   requireAdult(b.age);
   if(!['woman','man'].includes(b.gender))throw new DomainError(400,'Supported gender required');
   const referralCode=await validateInvite(b.referralCode);
   const id=randomUUID(),salt=randomBytes(16).toString('hex');
   const encoded=(await hash(b.password,salt,64)).toString('hex');
   return tx(()=>{
    const result=db.prepare(`
     INSERT INTO accounts(id,email,password,salt,gender,age,referral_code) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(email) DO NOTHING
    `).run(id,email,encoded,salt,b.gender,b.age,referralCode);
    if(result.changes===0){
     throw new DomainError(409,'If you already registered with this email, sign in or reset your password. Use a different email to create a new account.');
    }
    return{...issue({id,gender:b.gender,verified:0,referral_code:referralCode},label.trim()),identityVerification:'required'};
   });
  }
  const key=attempts.key(email);
  return attempts.check(key,async()=>{
   const user=db.prepare('SELECT * FROM accounts WHERE email=?').get(email);
   if(!await matches(b.password,user)){
    tx(()=>{
     if(!user||db.prepare('SELECT password FROM accounts WHERE id=?').get(user.id)?.password===user.password)attempts.failed(key);
    });
    throw new DomainError(401,'Invalid credentials');
   }
   return tx(()=>{
    const current=db.prepare('SELECT * FROM accounts WHERE id=?').get(user.id);
    if(!current||current.password!==user.password)throw new DomainError(401,'Credentials changed. Sign in again.');
    assertUnrestricted(db,current.id);
    if(current.deletion_requested_at)throw new DomainError(403,'Account deletion is pending. Cancel the request before signing in.');
    const result=mfa.enabled(current.id)?mfa.beginLogin(current,label.trim()):issue(current,label.trim(),'',req);
    attempts.clear(key);
    return result;
   });
  });
 }
 const claims=actor(req);
 if(p==='/logout'&&req.method==='POST')return tx(()=>{
  if(claims.scope||typeof claims.sid!=='string'||claims.sid.length!==43)throw new DomainError(401,'Invalid account session');
  const session=db.prepare('SELECT id FROM sessions WHERE token_hash=? AND account=?').get(digest(claims.sid),claims.sub);
  if(!session)throw new DomainError(401,'Invalid account session');
  const changed=db.prepare('UPDATE sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(new Date().toISOString(),session.id);
  if(changed.changes)authAudit(db,claims.sub,'session.revoked',session.id);
  return{status:'signed_out'};
 });
 let current=activeSession(db,claims,{allowPrivacy:p.startsWith('/privacy')&&!p.startsWith('/privacy/staff/')||p==='/mfa'&&req.method==='GET'});
 if(p==='/notification-delivery'||p.startsWith('/notification-delivery/'))return notificationMail.route(req,url,claims);
 if(p==='/identity'||p.startsWith('/identity/'))return identity.route(req,url,claims);
 if(current.access_kind==='privacy'&&p==='/mfa'&&req.method==='GET')return{enabled:Boolean(current.mfa_enabled)};
 if(p==='/privacy/location')return location(req,claims,current);
 if(p==='/staff/network-risk'||p.startsWith('/staff/network-risk/'))return networkReview(req,url,claims,'/staff/network-risk');
 if(p==='/privacy/billing'||p.startsWith('/privacy/billing/'))return billingAccess.privacy(req,url,claims);
 if(p==='/privacy/exports'||p.startsWith('/privacy/exports/'))return exports.route(req,url,claims);
 if(p.startsWith('/privacy/staff/'))return erasure.staffRoute(req,url,claims);
 if(p==='/privacy'||p.startsWith('/privacy/'))return privacy.route(req,url,claims);
 if(p.startsWith('/email/'))return emailActions.privateRoute(req,url,claims);
 if(p.startsWith('/mfa'))return mfa.route(req,url,claims);
 if(p==='/devices'||p.startsWith('/devices/'))return rememberedBrowsers.route(req,url,claims,current);
 if(p==='/sessions'&&req.method==='GET'){
  const now=Math.floor(Date.now()/1000);
  return db.prepare(`SELECT s.id,s.label,s.created_at,s.expires_at,d.label AS remembered_browser
   FROM sessions s JOIN accounts a ON a.id=s.account
   LEFT JOIN trusted_devices d ON d.id=s.device_id AND d.account=s.account
    AND d.credential_version=a.auth_version AND d.expires_at>?
   WHERE s.account=? AND s.revoked_at IS NULL AND s.expires_at>?
   ORDER BY s.created_at DESC LIMIT 100`).all(now,claims.sub,now).map(row=>({...row,current:row.id===current.id}));
 }
 if(p==='/security-events'&&req.method==='GET')return db.prepare('SELECT id,event,reference,created_at FROM auth_audit WHERE account=? ORDER BY id DESC LIMIT 50').all(claims.sub);
 const session=p.match(/^\/sessions\/([a-f0-9-]+)$/);
 if(session&&req.method==='DELETE')return tx(()=>{const row=db.prepare('SELECT id FROM sessions WHERE account=? AND id=?').get(claims.sub,session[1]);if(!row)throw new DomainError(404,'Session not found');const r=db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND id=? AND revoked_at IS NULL').run(new Date().toISOString(),claims.sub,row.id);if(r.changes)authAudit(db,claims.sub,'session.revoked',row.id);return{status:'revoked',current:row.id===current.id};});
 if(p==='/logout-all'&&req.method==='POST'){
  const b=await json(req);password(b.password);const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,user))throw new DomainError(403,'Current password is incorrect');
  return tx(()=>{current=activeSession(db,claims);if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub).password!==user.password)throw new DomainError(409,'Credentials changed. Sign in again.');db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').run(claims.sub);db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(new Date().toISOString(),claims.sub);authAudit(db,claims.sub,'sessions.revoked_all',current.id);return{status:'signed_out_everywhere'};});
 }
 if(p==='/password'&&req.method==='POST'){
  const b=await json(req);password(b.currentPassword);password(b.newPassword);if(b.currentPassword===b.newPassword)throw new DomainError(400,'Choose a different new password');const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.currentPassword,user))throw new DomainError(403,'Current password is incorrect');const salt=randomBytes(16).toString('hex'),encoded=(await hash(b.newPassword,salt,64)).toString('hex');
  return tx(()=>{activeSession(db,claims);if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub).password!==user.password)throw new DomainError(409,'Credentials changed. Sign in again.');db.prepare('UPDATE accounts SET password=?,salt=? WHERE id=?').run(encoded,salt,claims.sub);db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').run(claims.sub);db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(new Date().toISOString(),claims.sub);clearLoginAttempts(user.email);authAudit(db,claims.sub,'password.changed',current.id);return{status:'password_changed',signedOutEverywhere:true};});
 }
 throw new DomainError(404,'Not found');
},{sessionAuthority:true});

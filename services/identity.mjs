import {fraudReview} from './fraud-review.mjs';
import {randomUUID} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {json,binary} from './runtime.mjs';
import {activeSession,authAudit,digest} from './auth-store.mjs';
import {identityNoticeVersion,liveIdentity} from './identity-store.mjs';
import {identityConfig,stripeIdentity,identityDecision,safeIdentityUrl,verifyIdentityWebhook} from './identity-provider.mjs';
import {initErasureFence} from './erasure-fence.mjs';

const reference=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
const terminal=['verified','test_verified','rejected','canceled','expired','redacted','reverification_required'];
export function identityService(db,{tx,matches,password,mfa,config=identityConfig(),provider=stripeIdentity(config)}){
 const iso=()=>new Date().toISOString();
 const owner=(id,account)=>{const row=db.prepare('SELECT rowid AS cursor,* FROM identity_attempts WHERE id=? AND account=?').get(id,account);if(!row)throw new DomainError(404,'Verification not found');return row;};
 function audit(a,id,who,event,note=''){db.prepare('INSERT INTO identity_audit(account,attempt_id,actor,event,note,created_at) VALUES(?,?,?,?,?,?)').run(a,id,who,event,note,iso());}
 function notice(a,id,title,body){db.prepare('INSERT INTO identity_notices(account,attempt_id,title,body,created_at) VALUES(?,?,?,?,?)').run(a,id,title,body,iso());}
 function view(a){return{id:a.id,mode:a.mode,status:a.status,reasonCode:a.reason_code,version:a.version,country:a.country,createdAt:a.created_at,updatedAt:a.updated_at,expiresAt:a.expires_at,redactionState:a.redaction_state,canContinue:a.status==='requires_input'&&a.expires_at>Date.now()&&a.redaction_state==='none',canWithdraw:a.redaction_state==='none'&&a.status!=='redacted'};}
 function revoke(account){db.prepare('DELETE FROM identity_attestations WHERE account=?').run(account);db.prepare('UPDATE accounts SET verified=0,auth_version=auth_version+1 WHERE id=?').run(account);db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(iso(),account);db.prepare('DELETE FROM moderation_access WHERE account=?').run(account);authAudit(db,account,'identity.access_revoked','verification');}
 function underage(a){
  const id=randomUUID();if(db.prepare("SELECT 1 FROM moderation_cases WHERE account=? AND action='ban' AND status='active'").get(a.account))return;
  const reason='The identity check did not confirm that you are at least 18. Your account has been restricted. You can request an independent review through Account decisions & appeals.';
  db.prepare("INSERT INTO moderation_cases(id,account,report_id,action,reason_code,member_reason,staff_note,created_by,created_role,created_at,client_id,request_hash) VALUES(?,?,?,'ban','other',?,?,'identity-service','system',?,?,?)").run(id,a.account,'identity:'+a.id,reason,'Trusted live provider result: adult-age check failed. No date of birth retained.',iso(),a.id,digest('underage:'+a.id));
  db.prepare('INSERT INTO moderation_notices(account,case_id,title,body,created_at) VALUES(?,?,?,?,?)').run(a.account,id,'Adult-age verification required',reason,iso());
  db.prepare('INSERT INTO moderation_audit(account,case_id,actor,event,note,created_at) VALUES(?,?,?,?,?,?)').run(a.account,id,'identity-service','decision.identity_age','Trusted live age-check failure',iso());
 }
 function bound(session,a){const redacting=['processing','redacted'].includes(session.redaction?.status);if(session.object!=='identity.verification_session'||!/^vs_[A-Za-z0-9]{8,128}$/.test(session.id||'')||!redacting&&(session.client_reference_id!==a.account||session.metadata?.solace_attempt!==a.id)||session.type!=='document'||session.livemode!==(a.mode==='live'))throw new DomainError(503,'Identity session binding could not be verified');}
 async function processOne(){
  const a=tx(()=>{
   db.prepare('INSERT INTO identity_worker_health VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at').run(iso());
   db.prepare('DELETE FROM identity_events WHERE created_at<?').run(new Date(Date.now()-30*86400000).toISOString());
   if(!config.ready)return null;
   const row=db.prepare("SELECT * FROM identity_attempts WHERE mode=? AND next_check<=? AND lease_until<=? AND (status IN ('creating','requires_input','processing','needs_review','canceling') OR redaction_state IN ('requested','processing')) ORDER BY CASE WHEN redaction_state<>'none' THEN 0 ELSE 1 END,next_check,created_at LIMIT 1").get(config.mode,Date.now(),Date.now());if(!row)return null;
   const lease=randomUUID();db.prepare('UPDATE identity_attempts SET lease=?,lease_until=? WHERE id=?').run(lease,Date.now()+30000,row.id);return{...row,lease};
  });
  if(!a)return{processed:false,providerReady:config.ready};
  const currentLease=()=>db.prepare('SELECT * FROM identity_attempts WHERE id=? AND lease=? AND lease_until>?').get(a.id,a.lease,Date.now());
  try{
   const account=db.prepare('SELECT * FROM accounts WHERE id=?').get(a.account),cleaning=a.redaction_state!=='none'||!account||account.deletion_requested_at||account.auth_version!==a.credential_version||a.expires_at<=Date.now();
   if(cleaning&&db.prepare('SELECT 1 FROM privacy_holds WHERE account=? AND active=1').get(a.account))return tx(()=>{if(!currentLease())return{processed:false,status:'lease_lost'};db.prepare("UPDATE identity_attempts SET reason_code='retention_hold',next_check=?,lease=NULL,lease_until=0 WHERE id=?").run(Date.now()+60000,a.id);return{processed:true,status:'held'};});
   if(!a.provider_session_id){
    if(Date.now()-Date.parse(a.created_at)>=23*3600000)throw new DomainError(503,'creation_recovery_required');
    const session=await provider.create(a);bound(session,a);
    tx(()=>{if(!currentLease())throw new DomainError(409,'lease_lost');db.prepare('UPDATE identity_attempts SET provider_session_id=? WHERE id=?').run(session.id,a.id);});a.provider_session_id=session.id;
   }
   const session=await provider.retrieve(a.provider_session_id);bound(session,a);
   if(cleaning){
    let redacted=session;
    if(session.redaction?.status!=='redacted'&&session.redaction?.status!=='processing'&&session.status!=='processing')redacted=await provider.redact(a.provider_session_id,a.id);
    bound(redacted,a);const done=redacted.redaction?.status==='redacted';
    return tx(()=>{if(!currentLease())return{processed:false,status:'lease_lost'};const latest=owner(a.id,a.account);if(db.prepare('SELECT 1 FROM identity_attestations WHERE account=? AND attempt_id=?').get(a.account,a.id))revoke(a.account);db.prepare('UPDATE identity_attempts SET status=?,redaction_state=?,reason_code=?,version=version+1,updated_at=?,next_check=?,lease=NULL,lease_until=0,failures=0 WHERE id=?').run(done?'redacted':'canceling',done?'done':'processing',done?'':'provider_redaction_pending',iso(),Date.now()+30000,a.id);if(done)audit(a.account,a.id,'worker','identity.redacted');return{processed:true,status:done?'redacted':'canceling'};});
   }
   const decision=identityDecision(session,a,config);
   return tx(()=>{
    if(!currentLease())return{processed:false,status:'lease_lost'};const latest=owner(a.id,a.account),user=db.prepare('SELECT * FROM accounts WHERE id=?').get(a.account);
    if(!user||user.deletion_requested_at||user.auth_version!==a.credential_version||latest.redaction_state!=='none'){db.prepare("UPDATE identity_attempts SET redaction_state='requested',next_check=0,lease=NULL,lease_until=0 WHERE id=?").run(a.id);return{processed:true,status:'canceling'};}
    if(decision.status==='verified'&&db.prepare('SELECT 1 FROM identity_attestations WHERE document_fingerprint=? AND account<>?').get(decision.fingerprint,a.account)){decision.status='rejected';decision.reason='duplicate_document';}
    if(decision.status==='verified'){
     db.prepare('INSERT INTO identity_attestations VALUES(?,?,\'stripe\',1,1,?,?,?) ON CONFLICT(account) DO UPDATE SET attempt_id=excluded.attempt_id,provider=excluded.provider,livemode=1,adult=1,document_fingerprint=excluded.document_fingerprint,verified_at=excluded.verified_at,valid_until=excluded.valid_until').run(a.account,a.id,decision.fingerprint,iso(),decision.validUntil);
     db.prepare('UPDATE accounts SET verified=1,auth_version=auth_version+1 WHERE id=?').run(a.account);db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(iso(),a.account);db.prepare('UPDATE identity_attempts SET credential_version=credential_version+1 WHERE id=?').run(a.id);notice(a.account,a.id,'Identity verified','Your document, matching selfie and adult-age checks passed. Sign in again to use verified-member features.');
    }else if(['rejected','redacted'].includes(decision.status)){
     if(a.mode==='live'){revoke(a.account);if(decision.reason==='underage')underage(a);}notice(a.account,a.id,decision.reason==='underage'?'Adult-age check failed':'Verification needs attention','The check did not grant verified-member access. Open verification or Account decisions & appeals for the next step.');
    }
    const changed=latest.status!==decision.status||latest.reason_code!==decision.reason;
    db.prepare('UPDATE identity_attempts SET status=?,reason_code=?,version=version+?,updated_at=?,next_check=?,lease=NULL,lease_until=0,failures=0 WHERE id=?').run(decision.status,decision.reason,Number(changed),iso(),Date.now()+(decision.status==='requires_input'?300000:decision.status==='needs_review'?900000:15000),a.id);
    if(changed)audit(a.account,a.id,'worker','identity.'+decision.status,decision.reason);return{processed:true,status:decision.status};
   });
  }catch(e){return tx(()=>{if(!currentLease())return{processed:false,status:'lease_lost'};const failures=a.failures+1;db.prepare('UPDATE identity_attempts SET reason_code=?,next_check=?,failures=?,lease=NULL,lease_until=0 WHERE id=?').run(e.message==='creation_recovery_required'?'creation_recovery_required':'provider_unavailable',Date.now()+Math.min(900000,5000*2**Math.min(failures,7)),failures,a.id);return{processed:true,status:'retry'};});}
 }
 async function credentials(req,claims,b){password(b.password);const u=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,u))throw new DomainError(403,'Current password is incorrect');activeSession(db,claims);return u;}
 function proof(claims,u,code,staff=false){activeSession(db,claims);if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==u.password)throw new DomainError(409,'Credentials changed. Sign in again.');return staff?mfa.confirmModeration(claims.sub,code):mfa.consumeForRecovery(claims.sub,code,'identity_verification');}
 function checked(fn){const result=tx(fn);if(result.denied)throw new DomainError(result.denied,result.message);return result.value;}
 async function staff(req,claims,target=''){
  const session=activeSession(db,claims);if(!session.mfa_enabled||session.mfa_method!=='totp')throw new DomainError(403,'An authenticator-confirmed staff session is required');
  try{const r=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/staff/identity-context'+(target?'?account='+encodeURIComponent(target):''),{headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(1200)});if(!r.ok)throw new DomainError(r.status===403?403:503,'Identity review authority unavailable');const value=await r.json();activeSession(db,claims);if(value.targetIsStaff||target===claims.sub)throw new DomainError(403,'Staff targets require separate governance review');return value;}catch(e){throw e.status?e:new DomainError(503,'Identity review authority unavailable');}
 }
 const fraud=fraudReview(db,{
  source:'identity',transaction:tx,
  authorize:async(req,claims)=>(await staff(req,claims)).role,
  audit:(claims,role,event,row,note)=>audit(row?.subject??claims.sub,row?.reference??'fraud-queue',claims.sub,event,note),
 });
 initErasureFence(db,'auth');
 return{
  staff,
  async webhook(req){
   const raw=await binary(req,65536),event=verifyIdentityWebhook(raw,req.headers['stripe-signature'],config),hash=digest(raw);
   if(!event.type.startsWith('identity.verification_session.'))return{received:true,ignored:true};
   return tx(()=>{const old=db.prepare('SELECT body_hash FROM identity_events WHERE id=?').get(event.id);if(old){if(old.body_hash!==hash)throw new DomainError(409,'Webhook event changed');return{received:true,duplicate:true};}const session=event.data?.object;if(!session||typeof session.id!=='string')throw new DomainError(400,'Invalid session event');const a=db.prepare('SELECT * FROM identity_attempts WHERE provider_session_id=?').get(session.id);if(!a)return{received:true,ignored:true};if(a.mode!==config.mode)throw new DomainError(400,'Webhook mode mismatch');db.prepare('INSERT INTO identity_events VALUES(?,?,?,?)').run(event.id,hash,a.id,iso());if(event.type==='identity.verification_session.redacted'){if(db.prepare('SELECT 1 FROM identity_attestations WHERE account=? AND attempt_id=?').get(a.account,a.id))revoke(a.account);db.prepare("UPDATE identity_attempts SET redaction_state='requested',status='canceling',next_check=0 WHERE id=?").run(a.id);}else if(!terminal.includes(a.status))db.prepare('UPDATE identity_attempts SET next_check=0 WHERE id=?').run(a.id);return{received:true};});
  },
  async internal(req,url,a){if(url.pathname!=='/internal/identity/run'||req.method!=='POST'||a.scope!=='identity-worker'||a.sub!=='identity-worker')throw new DomainError(403,'Identity worker authorization required');await json(req);return processOne();},
  async beforeErase(account){
   const pending=db.prepare("SELECT * FROM identity_attempts WHERE account=? AND redaction_state<>'done'").all(account);if(!pending.length)return;
   tx(()=>{for(const a of pending)db.prepare("UPDATE identity_attempts SET redaction_state='requested',next_check=0 WHERE id=?").run(a.id);});
   throw new DomainError(503,'identity_redaction_pending');
  },
  async route(req,url,claims){
   const p=url.pathname;activeSession(db,claims);
   if(p==='/identity/staff/fraud'||p.startsWith('/identity/staff/fraud/'))return fraud(req,url,claims,'/identity/staff/fraud');
   if(p==='/identity'&&req.method==='GET')return{provider:'stripe',mode:config.mode,available:config.ready,noticeVersion:identityNoticeVersion,countries:config.ready?config.countries:[],verified:liveIdentity(db,claims.sub,db.prepare('SELECT verified FROM accounts WHERE id=?').get(claims.sub)?.verified),validUntil:db.prepare('SELECT valid_until FROM identity_attestations WHERE account=?').get(claims.sub)?.valid_until||null,items:db.prepare('SELECT * FROM identity_attempts WHERE account=? ORDER BY rowid DESC LIMIT 10').all(claims.sub).map(view),notices:db.prepare('SELECT title,body,created_at FROM identity_notices WHERE account=? ORDER BY id DESC LIMIT 10').all(claims.sub),workerReady:Boolean(db.prepare('SELECT 1 FROM identity_worker_health WHERE last_seen_at>?').get(new Date(Date.now()-60000).toISOString()))};
   if(p==='/identity/sessions'&&req.method==='POST'){
    if(!config.ready)throw new DomainError(503,'Identity verification is not activated yet');const b=await json(req);if(!reference(b.clientId)||b.consent!==true||b.noticeVersion!==identityNoticeVersion||!config.countries.includes(b.country))throw new DomainError(400,'Choose a supported country and accept the current verification notice');const u=await credentials(req,claims,b),hash=digest(JSON.stringify([b.country,b.noticeVersion]));
    return checked(()=>{const verified=proof(claims,u,b.code);if(verified.denied)return verified;const prior=db.prepare('SELECT * FROM identity_attempts WHERE account=? AND client_id=?').get(claims.sub,b.clientId);if(prior){if(prior.request_hash!==hash)throw new DomainError(409,'Request ID already belongs to a different verification');return{value:{...view(prior),duplicate:true}};}if(liveIdentity(db,claims.sub,u.verified))throw new DomainError(409,'Your identity verification is still valid');if(db.prepare("SELECT 1 FROM identity_attempts WHERE account=? AND (status IN ('creating','requires_input','processing','needs_review','canceling') OR redaction_state IN ('requested','processing'))").get(claims.sub))throw new DomainError(409,'Complete or withdraw your existing verification first');if(db.prepare('SELECT count(*) AS n FROM identity_attempts WHERE account=? AND created_at>?').get(claims.sub,new Date(Date.now()-86400000).toISOString()).n>=5)throw new DomainError(429,'Up to five verification attempts are allowed per day');const id=randomUUID(),at=iso();db.prepare('INSERT INTO identity_attempts(id,account,client_id,request_hash,mode,country,consent_version,consent_at,credential_version,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,claims.sub,b.clientId,hash,config.mode,b.country,identityNoticeVersion,at,u.auth_version,at,at,Date.now()+86400000);audit(claims.sub,id,claims.sub,'identity.consent_recorded',identityNoticeVersion);return{value:view(owner(id,claims.sub))};});
   }
   const action=p.match(/^\/identity\/sessions\/([a-f0-9-]{36})\/(continue|refresh|withdraw)$/);
   if(action&&req.method==='POST'){
    const b=await json(req),a=owner(action[1],claims.sub);
    if(action[2]==='continue'){if(!config.ready||a.mode!==config.mode||!view(a).canContinue)throw new DomainError(409,'This verification cannot be continued');const session=await provider.retrieve(a.provider_session_id);bound(session,a);activeSession(db,claims);const current=owner(a.id,claims.sub),u=db.prepare('SELECT auth_version FROM accounts WHERE id=?').get(claims.sub);if(current.version!==a.version||current.redaction_state!=='none'||u.auth_version!==a.credential_version||session.status!=='requires_input')throw new DomainError(409,'Verification changed. Refresh its status.');return{url:safeIdentityUrl(session.url)};}
    if(action[2]==='refresh'){if(a.next_check>Date.now()+5000)db.prepare('UPDATE identity_attempts SET next_check=? WHERE id=?').run(Date.now()+5000,a.id);return view(owner(a.id,claims.sub));}
    const u=await credentials(req,claims,b);return checked(()=>{const valid=proof(claims,u,b.code);if(valid.denied)return valid;const latest=owner(a.id,claims.sub);if(b.version!==latest.version||latest.redaction_state!=='none')throw new DomainError(409,'Verification changed. Refresh before withdrawing');if(db.prepare('SELECT 1 FROM identity_attestations WHERE account=? AND attempt_id=?').get(claims.sub,a.id))revoke(claims.sub);db.prepare("UPDATE identity_attempts SET status='canceling',redaction_state='requested',version=version+1,updated_at=?,next_check=0 WHERE id=?").run(iso(),a.id);audit(claims.sub,a.id,claims.sub,'identity.withdrawn');return{value:{status:'canceling'}};});
   }
   if(p==='/identity/staff'&&req.method==='GET'){
    await staff(req,claims);const before=url.searchParams.get('before'),filter=url.searchParams.get('filter')||'all';if(before!==null&&!/^[1-9]\d{0,14}$/.test(before)||!['all','needs_review','pending_redaction'].includes(filter))throw new DomainError(400,'Invalid queue filter');const rows=db.prepare(`SELECT rowid AS cursor,* FROM identity_attempts WHERE rowid<? ${filter==='needs_review'?"AND status='needs_review'":filter==='pending_redaction'?"AND redaction_state IN ('requested','processing')":''} ORDER BY rowid DESC LIMIT 31`).all(before?Number(before):Number.MAX_SAFE_INTEGER);return{items:rows.slice(0,30).map(a=>({...view(a),account:a.account})),nextCursor:rows.length>30?String(rows[29].cursor):null};
   }
   const review=p.match(/^\/identity\/staff\/([a-f0-9-]{36})\/(recheck|revoke)$/);
   if(review&&req.method==='POST'){
    const a=db.prepare('SELECT * FROM identity_attempts WHERE id=?').get(review[1]);if(!a)throw new DomainError(404,'Verification not found');await staff(req,claims,review[2]==='revoke'?a.account:'');const b=await json(req);if(typeof b.note!=='string'||b.note.trim().length<10||b.note.length>2000)throw new DomainError(400,'A review note of 10–2,000 characters is required');const u=await credentials(req,claims,b);
    return checked(()=>{const valid=proof(claims,u,b.code,true);if(valid.denied)return valid;const latest=owner(a.id,a.account);if(b.version!==latest.version)throw new DomainError(409,'Verification changed. Refresh before reviewing');if(review[2]==='revoke'){if(!db.prepare('SELECT 1 FROM identity_attestations WHERE account=? AND attempt_id=?').get(a.account,a.id))throw new DomainError(409,'This verification does not currently grant access');revoke(a.account);db.prepare("UPDATE identity_attempts SET status='reverification_required',redaction_state='requested',next_check=0,version=version+1,updated_at=? WHERE id=?").run(iso(),a.id);notice(a.account,a.id,'Please verify again','Your identity access was withdrawn after a staff review. Complete a new verification after provider cleanup.');}else{if(terminal.includes(latest.status))throw new DomainError(409,'This completed verification cannot be rechecked');db.prepare('UPDATE identity_attempts SET next_check=0,version=version+1 WHERE id=?').run(a.id);}audit(a.account,a.id,claims.sub,'identity.staff_'+review[2],b.note.trim());return{value:{status:'queued'}};});
   }
   throw new DomainError(404,'Not found');
  }
 };
}

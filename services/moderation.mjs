import {randomBytes,randomUUID} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {json,sign,secret} from './runtime.mjs';
import {activeSession,createSession,authAudit,digest} from './auth-store.mjs';
import {accountRestriction} from './moderation-store.mjs';
import {initErasureFence} from './erasure-fence.mjs';

const uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
const text=(v,min,max)=>{if(typeof v!=='string'||v.trim().length<min||v.length>max)throw new DomainError(400,`Text must contain ${min}–${max} characters`);return v.trim();};
const reasons=['harassment','impersonation','financial-solicitation','romance-scam','inappropriate-content','other'];
export function moderation(db,{tx,matches,password,mfa}){
 initErasureFence(db,'auth');
 const now=()=>new Date().toISOString();
 function audit(account,id,actor,event,note=''){db.prepare('INSERT INTO moderation_audit(account,case_id,actor,event,note,created_at) VALUES(?,?,?,?,?,?)').run(account,id,actor,event,note,now());}
 function notice(account,id,title,body){db.prepare('INSERT INTO moderation_notices(account,case_id,title,body,created_at) VALUES(?,?,?,?,?)').run(account,id,title,body,now());}
 function row(id){const c=db.prepare('SELECT rowid AS cursor,* FROM moderation_cases WHERE id=?').get(id);if(!c)throw new DomainError(404,'Decision not found');return c;}
 function memberView(c){const appeal=db.prepare('SELECT id,body,status,version,created_at,reviewed_at,response FROM moderation_appeals WHERE case_id=?').get(c.id);return{id:c.id,action:c.action,reasonCode:c.reason_code,reason:c.member_reason,createdAt:c.created_at,untilAt:c.until_at,status:c.status==='active'&&c.until_at&&c.until_at<=Date.now()?'expired':c.status,version:c.version,resolution:c.resolution,resolvedAt:c.resolved_at,appeal:appeal||null};}
 function staffView(c){return{...c,effective_status:memberView(c).status,appeal:db.prepare('SELECT * FROM moderation_appeals WHERE case_id=?').get(c.id)||null};}
 async function staff(req,claims,report=''){
  const s=activeSession(db,claims);if(!s.mfa_enabled||s.mfa_method!=='totp')throw new DomainError(403,'An authenticator-confirmed staff session is required');
  let value;
  try{const r=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/staff/moderation-context'+(report?'?report='+encodeURIComponent(report):''),{headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(1500)});if(!r.ok)throw new DomainError(r.status===403?403:r.status===404?404:503,'Moderation authority unavailable');value=await r.json();}catch(e){throw e.status?e:new DomainError(503,'Moderation authority unavailable');}
  activeSession(db,claims);if(!['global_admin','admin','security'].includes(value.role))throw new DomainError(403,'Moderation role required');return value;
 }
 async function credentials(req,claims,b){password(b.password);const u=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,u))throw new DomainError(403,'Current password is incorrect');activeSession(db,claims);return u;}
 function recheck(claims,u){activeSession(db,claims);if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==u.password)throw new DomainError(409,'Credentials changed. Sign in again.');}
 function stepUp(claims,fn,code){const r=tx(()=>{const proof=mfa.confirmModeration(claims.sub,code);if(proof.denied)return proof;return{value:fn()};});if(r.denied)throw new DomainError(r.denied,r.message);return r.value;}
 function revoke(account){db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').run(account);db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(now(),account);db.prepare('DELETE FROM moderation_access WHERE account=?').run(account);authAudit(db,account,'moderation.access_changed','account');}
 function portal(req){const token=req.headers['x-moderation-access'];if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw new DomainError(401,'Open the decisions portal again');const s=db.prepare('SELECT s.*,a.auth_version AS current_version,a.deletion_requested_at FROM moderation_access s JOIN accounts a ON a.id=s.account WHERE token_hash=?').get(digest(token));if(!s||s.expires_at<=Date.now()||s.auth_version!==s.current_version||s.deletion_requested_at)throw new DomainError(401,'Decisions portal access expired. Open it again.');return s.account;}
 return{
  async publicRoute(req,url){
   const p=url.pathname;
   if(p==='/moderation/access'&&req.method==='POST'){
    const b=await json(req);if(typeof b.email!=='string'||b.email.length>254)throw new DomainError(400,'Email required');password(b.password);const email=b.email.trim().toLowerCase(),key=digest(secret+'|moderation|'+email),timestamp=Date.now();
    tx(()=>{db.prepare('DELETE FROM moderation_access WHERE expires_at<=?').run(timestamp);db.prepare('DELETE FROM moderation_access_limits WHERE window_at<=?').run(timestamp-900000);db.prepare('INSERT INTO moderation_access_limits VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1').run(key,timestamp);});
    if(db.prepare('SELECT attempts FROM moderation_access_limits WHERE key=?').get(key).attempts>6)throw new DomainError(429,'Too many portal attempts. Try again in 15 minutes.');
    const u=db.prepare('SELECT * FROM accounts WHERE email=?').get(email);if(!await matches(b.password,u)||u?.deletion_requested_at)throw new DomainError(403,'Unable to open the portal with these credentials');
    const result=tx(()=>{const current=db.prepare('SELECT * FROM accounts WHERE id=?').get(u.id);if(!current||current.password!==u.password||current.deletion_requested_at)throw new DomainError(403,'Credentials changed');const proof=mfa.consumeForRecovery(u.id,b.code,'moderation_portal');if(proof.denied)return proof;const token=randomBytes(32).toString('base64url');db.prepare('DELETE FROM moderation_access WHERE account=?').run(u.id);db.prepare('INSERT INTO moderation_access VALUES(?,?,?,?)').run(digest(token),u.id,current.auth_version,Date.now()+600000);db.prepare("UPDATE sessions SET revoked_at=? WHERE account=? AND access_kind='privacy' AND revoked_at IS NULL").run(now(),u.id);const session=createSession(db,u.id,'Decisions portal privacy access','','privacy'),exp=Math.floor(Date.now()/1000)+600;db.prepare('UPDATE sessions SET expires_at=? WHERE id=?').run(exp,session.id);authAudit(db,u.id,'moderation.portal_opened','decisions');return{accessToken:token,expiresIn:600,privacySession:{token:sign({sub:u.id,sid:session.sid,exp}),expiresIn:600}};});
    if(result.denied)throw new DomainError(result.denied,result.message);return result;
   }
   const account=portal(req);
   if(p==='/moderation/decisions'&&req.method==='GET'){
    const before=url.searchParams.get('before');if(before!==null&&!/^[1-9]\d{0,14}$/.test(before))throw new DomainError(400,'Invalid cursor');
    const rows=db.prepare('SELECT rowid AS cursor,* FROM moderation_cases WHERE account=? AND rowid<? ORDER BY rowid DESC LIMIT 21').all(account,before?Number(before):Number.MAX_SAFE_INTEGER);
    return{restricted:Boolean(accountRestriction(db,account)),items:rows.slice(0,20).map(memberView),nextCursor:rows.length>20?String(rows[19].cursor):null,notices:db.prepare('SELECT id,case_id,title,body,created_at,read_at FROM moderation_notices WHERE account=? ORDER BY id DESC LIMIT 30').all(account)};
   }
   const appeal=p.match(/^\/moderation\/cases\/([a-f0-9-]{36})\/appeal$/);
   if(appeal&&req.method==='POST'){
    const b=await json(req),body=text(b.body,20,3000);if(!Number.isInteger(b.version))throw new DomainError(400,'Decision version required');
    return tx(()=>{portal(req);const c=row(appeal[1]);if(c.account!==account)throw new DomainError(404,'Decision not found');const previous=db.prepare('SELECT id,body,status FROM moderation_appeals WHERE case_id=?').get(c.id);if(previous){if(previous.body===body)return{id:previous.id,status:previous.status,duplicate:true};throw new DomainError(409,'One appeal is allowed for each decision. Your appeal is already recorded.');}if(c.version!==b.version)throw new DomainError(409,'Decision changed. Refresh before appealing.');if(c.status==='lifted')throw new DomainError(409,'This decision has already been lifted');const id=randomUUID();db.prepare('INSERT INTO moderation_appeals(id,case_id,account,body,created_at) VALUES(?,?,?,?,?)').run(id,c.id,account,body,now());audit(account,c.id,account,'appeal.submitted');notice(account,c.id,'Appeal received','An independent authorized reviewer can review your appeal. Check this portal for the outcome.');return{id,status:'pending'};});
   }
   if(p==='/moderation/notices/read'&&req.method==='POST'){const b=await json(req);if(!Number.isSafeInteger(b.through)||b.through<1)throw new DomainError(400,'Last displayed notice required');db.prepare('UPDATE moderation_notices SET read_at=COALESCE(read_at,?) WHERE account=? AND id<=?').run(now(),account,b.through);return{status:'read'};}
   if(p==='/moderation/close'&&req.method==='POST'){db.prepare("UPDATE sessions SET revoked_at=? WHERE account=? AND access_kind='privacy' AND revoked_at IS NULL").run(now(),account);db.prepare('DELETE FROM moderation_access WHERE token_hash=?').run(digest(req.headers['x-moderation-access']));return{status:'closed'};}
   throw new DomainError(404,'Not found');
  },
  async staffRoute(req,url,claims){
   const p=url.pathname;
   const history=p.match(/^\/moderation\/staff\/cases\/([a-f0-9-]{36})\/audit$/);
   if(history&&req.method==='GET'){await staff(req,claims);row(history[1]);return db.prepare('SELECT actor,event,note,created_at FROM moderation_audit WHERE case_id=? ORDER BY id DESC LIMIT 100').all(history[1]);}
   if(p==='/moderation/staff/cases'&&req.method==='GET'){
    await staff(req,claims);const before=url.searchParams.get('before'),filter=url.searchParams.get('filter')||'all';if(before!==null&&!/^[1-9]\d{0,14}$/.test(before)||!['all','restricted','appeals'].includes(filter))throw new DomainError(400,'Invalid queue filter');
    const rows=db.prepare(`SELECT rowid AS cursor,* FROM moderation_cases WHERE rowid<? ${filter==='appeals'?"AND EXISTS(SELECT 1 FROM moderation_appeals a WHERE a.case_id=moderation_cases.id AND a.status='pending')":filter==='restricted'?"AND status='active' AND action IN ('suspend','ban') AND (until_at IS NULL OR until_at>?)":''} ORDER BY rowid DESC LIMIT 31`).all(...[before?Number(before):Number.MAX_SAFE_INTEGER,...(filter==='restricted'?[Date.now()]:[])]);
    audit(claims.sub,'queue',claims.sub,'moderation.queue_viewed');return{items:rows.slice(0,30).map(staffView),nextCursor:rows.length>30?String(rows[29].cursor):null};
   }
   if(p==='/moderation/staff/cases'&&req.method==='POST'){
    const b=await json(req);if(!uuid(b.reportId)||!uuid(b.clientId)||!['warning','suspend','ban'].includes(b.action)||!reasons.includes(b.reasonCode))throw new DomainError(400,'A report, action, reason and unique request ID are required');
    const reason=text(b.reason,10,1000),note=text(b.note,10,2000),days=b.action==='suspend'?b.days:null;if(b.action==='suspend'&&![1,3,7,14,30].includes(days))throw new DomainError(400,'Choose a suspension of 1, 3, 7, 14 or 30 days');
    const context=await staff(req,claims,b.reportId);if(context.targetIsStaff||context.report.subject===claims.sub)throw new DomainError(403,'Staff accounts and self-directed decisions require separate governance review');if(context.report.assigned_to&&context.report.assigned_to!==claims.sub&&context.role==='security')throw new DomainError(403,'This report is assigned to another reviewer');if(context.report.status==='dismissed')throw new DomainError(409,'A dismissed report cannot authorize enforcement');if(b.action==='ban'&&context.role==='security'||b.action==='suspend'&&context.role==='security'&&days>7)throw new DomainError(403,'Security may warn or suspend for up to seven days. Admin approval is required for longer restrictions.');
    const u=await credentials(req,claims,b),fingerprint=digest(JSON.stringify([b.reportId,b.action,b.reasonCode,reason,note,days]));
    function duplicate(){const prior=db.prepare('SELECT * FROM moderation_cases WHERE created_by=? AND client_id=?').get(claims.sub,b.clientId);if(prior){if(prior.request_hash!==fingerprint)throw new DomainError(409,'Request ID already belongs to a different decision');return{id:prior.id,duplicate:true};}}
    const prior=duplicate();if(prior)return prior;
    return stepUp(claims,()=>{recheck(claims,u);const previous=duplicate();if(previous)return previous;const target=db.prepare('SELECT id,deletion_requested_at FROM accounts WHERE id=?').get(context.report.subject);if(!target||target.deletion_requested_at)throw new DomainError(409,'Target account is unavailable or pending erasure');if(b.action!=='warning'&&accountRestriction(db,target.id))throw new DomainError(409,'An active restriction already exists. Review it before adding another.');
     const id=randomUUID(),until=days?Date.now()+days*86400000:null;db.prepare('INSERT INTO moderation_cases(id,account,report_id,action,reason_code,member_reason,staff_note,created_by,created_role,created_at,until_at,client_id,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,target.id,b.reportId,b.action,b.reasonCode,reason,note,claims.sub,context.role,now(),until,b.clientId,fingerprint);
     if(b.action!=='warning')revoke(target.id);audit(target.id,id,claims.sub,'decision.'+b.action,note);notice(target.id,id,b.action==='warning'?'Account warning':'Account access restricted',reason);return{id,version:0,status:'active'};
    },b.code);
   }
   const review=p.match(/^\/moderation\/staff\/cases\/([a-f0-9-]{36})\/(lift|appeal)$/);
   if(review&&req.method==='POST'){
    const b=await json(req),note=text(b.note,10,2000),response=text(b.response,10,1000);if(!Number.isInteger(b.version)||!['grant','deny'].includes(b.outcome)&&review[2]==='appeal')throw new DomainError(400,'Current version and appeal outcome required');
    const context=await staff(req,claims);if(!['global_admin','admin'].includes(context.role))throw new DomainError(403,'An independent Admin or Global Admin must review this decision');const u=await credentials(req,claims,b);
    return stepUp(claims,()=>{recheck(claims,u);const c=row(review[1]);if(c.created_by===claims.sub||c.account===claims.sub)throw new DomainError(403,'An independent reviewer must handle this decision');if(!db.prepare('SELECT id FROM accounts WHERE id=? AND deletion_requested_at IS NULL').get(c.account))throw new DomainError(409,'Account unavailable or pending erasure');
     const appeal=review[2]==='appeal'?db.prepare('SELECT * FROM moderation_appeals WHERE case_id=?').get(c.id):null;
     if(review[2]==='appeal'){if(!appeal)throw new DomainError(404,'Appeal not found');if(appeal.status!=='pending'||appeal.version!==b.version||c.version!==b.caseVersion)throw new DomainError(409,'Appeal or decision changed. Refresh before reviewing.');}
     else if(c.version!==b.version||c.status!=='active')throw new DomainError(409,'Decision changed. Refresh before reviewing.');
     const lift=review[2]==='lift'||b.outcome==='grant';if(lift){db.prepare("UPDATE moderation_cases SET status='lifted',version=version+1,resolved_by=?,resolved_at=?,resolution=? WHERE id=?").run(claims.sub,now(),response,c.id);revoke(c.account);}
     if(appeal)db.prepare('UPDATE moderation_appeals SET status=?,version=version+1,reviewed_by=?,reviewed_at=?,response=?,staff_note=? WHERE id=?').run(lift?'granted':'denied',claims.sub,now(),response,note,appeal.id);
     // A direct lift also settles a pending appeal, avoiding a stale second decision.
     if(!appeal&&lift)db.prepare("UPDATE moderation_appeals SET status='granted',version=version+1,reviewed_by=?,reviewed_at=?,response=?,staff_note=? WHERE case_id=? AND status='pending'").run(claims.sub,now(),response,note,c.id);
     audit(c.account,c.id,claims.sub,appeal?'appeal.'+(lift?'granted':'denied'):'decision.lifted',note);notice(c.account,c.id,lift?'Restriction lifted':'Appeal reviewed',response+(lift?' Sign in again to continue. Previous sessions remain revoked.':''));return{status:lift?'lifted':'denied'};
    },b.code);
   }
   throw new DomainError(404,'Not found');
  }
 };
}

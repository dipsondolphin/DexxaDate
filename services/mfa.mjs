import {randomBytes} from 'node:crypto';
import {json} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {activeSession,authAudit,digest} from './auth-store.mjs';
import {base32,mfaKey,sealSecret,openSecret,totpStep} from './mfa-crypto.mjs';

export function mfaService(db,{tx,issue,matches,password}){
 const now=()=>Math.floor(Date.now()/1000);
 function blocked(account){const row=db.prepare('SELECT * FROM mfa_failures WHERE account=?').get(account);return row&&row.window_at>now()-900&&row.failures>=10;}
 function failed(account){const row=db.prepare('SELECT * FROM mfa_failures WHERE account=?').get(account);if(!row||row.window_at<=now()-900)db.prepare('INSERT INTO mfa_failures VALUES(?,?,1) ON CONFLICT(account) DO UPDATE SET window_at=excluded.window_at,failures=1').run(account,now());else db.prepare('UPDATE mfa_failures SET failures=failures+1 WHERE account=?').run(account);}
 function recovery(account){const codes=Array.from({length:8},()=>randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g).join('-'));db.prepare('DELETE FROM mfa_recovery WHERE account=?').run(account);for(const code of codes)db.prepare('INSERT INTO mfa_recovery(account,code_hash) VALUES(?,?)').run(account,digest(code.replaceAll('-','')));return codes;}
 function proof(account,code,factor,allowRecovery=true){
  mfaKey();
  const normalized=typeof code==='string'?code.trim():'';
  if(/^\d{6}$/.test(normalized)){const step=totpStep(openSecret(account,factor.secret),normalized,factor.last_step);if(step!==null){db.prepare('UPDATE mfa_factors SET last_step=? WHERE account=?').run(step,account);return'totp';}}
  const backup=normalized.replaceAll('-','').toUpperCase();
  if(allowRecovery&&/^[A-F0-9]{32}$/.test(backup)){const result=db.prepare('UPDATE mfa_recovery SET used_at=? WHERE account=? AND code_hash=? AND used_at IS NULL').run(new Date().toISOString(),account,digest(backup));if(result.changes)return'recovery';}
  return null;
 }
 function checked(fn){const result=tx(fn);if(result.denied)throw new DomainError(result.denied,result.message);return result.value;}
 function deny(status,message){return{denied:status,message};}
 async function credentials(req,claims){const b=await json(req);password(b.password);const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,user))throw new DomainError(403,'Current password is incorrect');return{b,user};}
 function recheck(claims,user){const session=activeSession(db,claims);if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub).password!==user.password)throw new DomainError(409,'Credentials changed. Sign in again.');return session;}
 function invalidate(account,except){db.prepare('UPDATE accounts SET auth_version=auth_version+1 WHERE id=?').run(account);db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL AND id<>?').run(new Date().toISOString(),account,except||'');}
 return{
  confirmModeration(account,code){const factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(account);if(!factor?.enabled)return deny(403,'Authenticator MFA is required for moderation');if(blocked(account))return deny(429,'Too many verification attempts. Try again in 15 minutes.');if(!proof(account,code,factor,false)){failed(account);authAudit(db,account,'mfa.failed','moderation');return deny(403,'A fresh authenticator code is required; recovery codes cannot authorize moderation');}db.prepare('DELETE FROM mfa_failures WHERE account=?').run(account);authAudit(db,account,'mfa.verified','moderation');return{valid:true};},
  confirmStaffAction(account,code,action){
   const factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(account);
   if(!factor?.enabled)return deny(403,'Authenticator MFA is required for this staff action');
   if(blocked(account))return deny(429,'Too many verification attempts. Try again in 15 minutes.');
   if(!proof(account,code,factor,false)){
    failed(account);authAudit(db,account,'mfa.failed',action);
    return deny(403,'A fresh authenticator code is required for this staff action');
   }
   db.prepare('DELETE FROM mfa_failures WHERE account=?').run(account);
   authAudit(db,account,'mfa.verified',action);
   return{valid:true};
  },
  confirmErasureReview(account,code){const factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(account);if(!factor?.enabled)return deny(403,'Authenticator MFA is required for erasure review');if(blocked(account))return deny(429,'Too many verification attempts. Try again in 15 minutes.');if(!proof(account,code,factor,false)){failed(account);authAudit(db,account,'mfa.failed','erasure_review');return deny(403,'A fresh authenticator code is required; recovery codes cannot approve erasure');}db.prepare('DELETE FROM mfa_failures WHERE account=?').run(account);authAudit(db,account,'mfa.verified','erasure_review');return{valid:true};},
  consumeForRecovery(account,code,context='password_reset'){const factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(account);if(!factor?.enabled)return{valid:true};if(blocked(account))return deny(429,'Too many verification attempts. Try again in 15 minutes.');const method=proof(account,code,factor);if(!method){failed(account);authAudit(db,account,'mfa.failed',context);return deny(403,'An unused authenticator code or recovery code is required. MFA remains enabled.');}db.prepare('DELETE FROM mfa_failures WHERE account=?').run(account);authAudit(db,account,'mfa.verified',context);return{valid:true};},
  confirmDeviceEnrollment(account,code){
   const factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(account);
   if(!factor?.enabled)return deny(403,'Authenticator MFA is required');
   if(blocked(account))return deny(429,'Too many verification attempts. Try again in 15 minutes.');
   if(!proof(account,code,factor,false)){
    failed(account);authAudit(db,account,'mfa.failed','device_enrollment');
    return deny(403,'Enter a fresh authenticator code. A recovery code cannot remember a browser.');
   }
   db.prepare('DELETE FROM mfa_failures WHERE account=?').run(account);
   authAudit(db,account,'mfa.verified','device_enrollment');
   return{valid:true};
  },
  enabled(account){return Boolean(db.prepare('SELECT enabled FROM mfa_factors WHERE account=?').get(account)?.enabled);},
  beginLogin(user,label){mfaKey();if(blocked(user.id))throw new DomainError(429,'Too many verification attempts. Try again in 15 minutes.');const challenge=randomBytes(32).toString('base64url'),expiresAt=now()+300;db.prepare('INSERT INTO mfa_challenges(token_hash,account,label,auth_version,expires_at) VALUES(?,?,?,?,?)').run(digest(challenge),user.id,label,user.auth_version,expiresAt);authAudit(db,user.id,'mfa.challenge_created','login');return{mfaRequired:true,challenge,expiresIn:300,expiresAt:expiresAt*1000};},
  async completeLogin(req){
   const b=await json(req);if(typeof b.challenge!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(b.challenge))throw new DomainError(403,'Invalid or expired verification challenge');
   return checked(()=>{
    const c=db.prepare('SELECT * FROM mfa_challenges WHERE token_hash=?').get(digest(b.challenge));if(!c||c.used_at||c.expires_at<=now()||c.attempts>=5)return deny(403,'Invalid or expired verification challenge');
    const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(c.account),factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(c.account);
    if(!user||user.auth_version!==c.auth_version||!factor?.enabled)return deny(403,'Invalid or expired verification challenge');
    if(blocked(c.account))return deny(429,'Too many verification attempts. Try again in 15 minutes.');
    const method=proof(c.account,b.code,factor);if(!method){failed(c.account);db.prepare('UPDATE mfa_challenges SET attempts=attempts+1 WHERE token_hash=?').run(c.token_hash);authAudit(db,c.account,'mfa.failed','login');return deny(403,'Invalid or already used code. Try a new authenticator code or an unused recovery code.');}
    db.prepare('DELETE FROM mfa_failures WHERE account=?').run(c.account);db.prepare('UPDATE mfa_challenges SET used_at=? WHERE token_hash=?').run(new Date().toISOString(),c.token_hash);authAudit(db,c.account,'mfa.verified',method);return{value:issue(user,c.label,method,req)};
   });
  },
  async route(req,url,claims){
   const p=url.pathname;
   if(p==='/mfa'&&req.method==='GET'){const factor=db.prepare('SELECT enabled FROM mfa_factors WHERE account=?').get(claims.sub);return{configured:/^[a-fA-F0-9]{64}$/.test(process.env.MFA_ENCRYPTION_KEY||''),enabled:Boolean(factor?.enabled),sessionMethod:activeSession(db,claims).mfa_method,recoveryCodesRemaining:db.prepare('SELECT count(*) AS n FROM mfa_recovery WHERE account=? AND used_at IS NULL').get(claims.sub).n};}
   if(p==='/mfa/setup'&&req.method==='DELETE')return tx(()=>{const s=activeSession(db,claims);db.prepare('DELETE FROM mfa_factors WHERE account=? AND enabled=0 AND pending_session=?').run(claims.sub,s.id);return{status:'cancelled'};});
   if(!['/mfa/setup','/mfa/enable','/mfa/disable','/mfa/recovery'].includes(p)||req.method!=='POST')throw new DomainError(404,'Not found');
   const {b,user}=await credentials(req,claims);mfaKey();
   if(p==='/mfa/setup')return tx(()=>{const s=recheck(claims,user);if(this.enabled(claims.sub))throw new DomainError(409,'MFA is already enabled');const secret=base32(randomBytes(20)),encrypted=sealSecret(claims.sub,secret);db.prepare('INSERT INTO mfa_factors(account,secret,pending_session,expires_at) VALUES(?,?,?,?) ON CONFLICT(account) DO UPDATE SET secret=excluded.secret,pending_session=excluded.pending_session,expires_at=excluded.expires_at,last_step=-1').run(claims.sub,encrypted,s.id,now()+600);authAudit(db,claims.sub,'mfa.enrollment_started',s.id);return{secret,issuer:'DexxaDate',account:user.email,period:30,digits:6,expiresIn:600};});
   return checked(()=>{
    const s=recheck(claims,user),factor=db.prepare('SELECT * FROM mfa_factors WHERE account=?').get(claims.sub),enabling=p==='/mfa/enable';
    if(enabling?(!factor||factor.enabled||factor.pending_session!==s.id||factor.expires_at<=now()):!factor?.enabled)return deny(409,enabling?'Start a new MFA setup from this session':'MFA is not enabled');
    if(blocked(claims.sub))return deny(429,'Too many verification attempts. Try again in 15 minutes.');
    const method=proof(claims.sub,b.code,factor,!enabling);if(!method){failed(claims.sub);authAudit(db,claims.sub,'mfa.failed','management');return deny(403,'Invalid or already used code. Wait for a new authenticator code or use an unused recovery code.');}
    db.prepare('DELETE FROM mfa_failures WHERE account=?').run(claims.sub);
    if(enabling){db.prepare('UPDATE mfa_factors SET enabled=1,pending_session=NULL,expires_at=0 WHERE account=?').run(claims.sub);invalidate(claims.sub);const session=issue(user,s.label,'totp'),codes=recovery(claims.sub);authAudit(db,claims.sub,'mfa.enabled',s.id);return{value:{enabled:true,recoveryCodes:codes,session,previousSessionsRevoked:true}};}
    if(p==='/mfa/recovery'){const codes=recovery(claims.sub);authAudit(db,claims.sub,'mfa.recovery_rotated',s.id);return{value:{recoveryCodes:codes}};}
    db.prepare('DELETE FROM mfa_factors WHERE account=?').run(claims.sub);db.prepare('DELETE FROM mfa_recovery WHERE account=?').run(claims.sub);invalidate(claims.sub);authAudit(db,claims.sub,'mfa.disabled',s.id);return{value:{enabled:false,signedOutEverywhere:true}};
   });
  }
 };
}

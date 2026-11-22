import {randomBytes,randomUUID,scrypt} from 'node:crypto';
import {promisify} from 'node:util';
import {json,secret} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {digest,activeSession,authAudit} from './auth-store.mjs';
import {initMail,mailConfig,requireMail,queueMail} from './mail-outbox.mjs';
const hash=promisify(scrypt),generic={message:'If the account exists and requests are allowed, recovery instructions have been queued.'};
const resetComplete={status:'password_reset',signedOutEverywhere:true,mfaPreserved:true};
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const requestPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function accountEmail(db,{tx,password,mfa,matches,onReset}){
 initMail(db);const now=()=>Math.floor(Date.now()/1000);
 function expire(){db.prepare("UPDATE auth_mail SET payload='',status='expired' WHERE payload<>'' AND action_id IN (SELECT t.id FROM account_actions t JOIN accounts a ON a.id=t.account WHERE t.expires_at<=? OR t.used_at IS NOT NULL OR t.auth_version<>a.auth_version)").run(now());}
 function allowed(email,purpose){const key=digest(secret+'|'+purpose+'|'+email),r=db.prepare('SELECT * FROM action_requests WHERE request_key=?').get(key),at=now();if(r&&r.window_at>at-3600&&(r.requests>=3||r.last_at>at-60))return false;db.prepare('INSERT INTO action_requests VALUES(?,?,?,1) ON CONFLICT(request_key) DO UPDATE SET window_at=excluded.window_at,last_at=excluded.last_at,requests=?').run(key,r&&r.window_at>at-3600?r.window_at:at,at,r&&r.window_at>at-3600?r.requests+1:1);return true;}
 function issue(user,purpose,config){db.prepare('UPDATE account_actions SET used_at=? WHERE account=? AND purpose=? AND used_at IS NULL').run(new Date().toISOString(),user.id,purpose);expire();const token=randomBytes(32).toString('base64url'),id=randomUUID();db.prepare('INSERT INTO account_actions(id,token_hash,account,purpose,auth_version,expires_at) VALUES(?,?,?,?,?,?)').run(id,digest(token),user.id,purpose,user.auth_version,now()+900);queueMail(db,{id,purpose},user.email,token,config);authAudit(db,user.id,'email.'+purpose+'_requested',id);}
 function action(token,purpose){if(typeof token!=='string'||!tokenPattern.test(token))return null;return db.prepare('SELECT t.*,a.email,a.email_verified,a.password FROM account_actions t JOIN accounts a ON a.id=t.account WHERE t.token_hash=? AND t.purpose=? AND t.used_at IS NULL AND t.expires_at>? AND t.auth_version=a.auth_version AND t.attempts<5 AND a.deletion_requested_at IS NULL').get(digest(token),purpose,now());}
 function invalid(){throw new DomainError(400,'This link is invalid, expired or already used. Request a new one.');}
 async function confirmResetRetry(token,requestHash,newPassword){
  if(!requestHash||typeof token!=='string'||!tokenPattern.test(token))invalid();
  const receipt=db.prepare(`SELECT a.id,a.salt,a.password,a.auth_version,t.expires_at FROM account_actions t JOIN accounts a ON a.id=t.account
   WHERE t.token_hash=? AND t.purpose='reset' AND t.reset_request_hash=? AND t.used_at IS NOT NULL
   AND t.expires_at>? AND t.auth_version+1=a.auth_version AND a.deletion_requested_at IS NULL`)
   .get(digest(token),requestHash,now());
  if(!receipt||!await matches(newPassword,receipt))invalid();
  const current=db.prepare('SELECT auth_version,password,deletion_requested_at FROM accounts WHERE id=?').get(receipt.id);
  if(receipt.expires_at<=now()||!current||current.deletion_requested_at||current.auth_version!==receipt.auth_version||current.password!==receipt.password)invalid();
  return resetComplete;
 }
 return{
  async publicRoute(req,url){const p=url.pathname,config=mailConfig();
   if(p==='/email/capabilities'&&req.method==='GET')return{mode:config.mode,ready:config.ready};
   if(p==='/password/forgot'&&req.method==='POST'){
    const b=await json(req);if(typeof b.email!=='string'||b.email.length>254||!/^\S+@\S+\.\S+$/.test(b.email))throw new DomainError(400,'Enter a valid email address');requireMail(config);const started=Date.now(),email=b.email.trim().toLowerCase();
    tx(()=>{expire();if(!allowed(email,'reset'))return;const user=db.prepare('SELECT * FROM accounts WHERE email=? AND deletion_requested_at IS NULL').get(email);if(user)issue(user,'reset',config);});
    // Best-effort equal response floor; known and unknown accounts use the same response.
    await new Promise(r=>setTimeout(r,Math.max(0,150-(Date.now()-started))));return{...generic,deliveryMode:config.mode};
   }
   if(p==='/email/confirm'&&req.method==='POST'){
    const b=await json(req);return tx(()=>{const row=action(b.token,'verify');if(!row)invalid();const mail=db.prepare('SELECT mode FROM auth_mail WHERE action_id=?').get(row.id);db.prepare('UPDATE accounts SET email_verified=1,email_verification_source=? WHERE id=?').run(mail.mode,row.account);db.prepare('UPDATE account_actions SET used_at=? WHERE id=?').run(new Date().toISOString(),row.id);expire();authAudit(db,row.account,'email.confirmed',row.id);return{status:'email_confirmed',source:mail.mode,identityVerified:false};});
   }
   if(p==='/password/reset'&&req.method==='POST'){
    const b=await json(req);
    password(b.newPassword);
    if(b.requestId!==undefined&&(typeof b.requestId!=='string'||!requestPattern.test(b.requestId)))throw new DomainError(400,'Invalid password reset request identifier');
    const requestHash=b.requestId?digest(b.requestId):null;
    if(!action(b.token,'reset'))return confirmResetRetry(b.token,requestHash,b.newPassword);
    const salt=randomBytes(16).toString('hex'),encoded=(await hash(b.newPassword,salt,64)).toString('hex');
    const result=tx(()=>{
     const row=action(b.token,'reset');
     if(!row)return null;
     const proof=mfa.consumeForRecovery(row.account,b.code);
     if(proof.denied){db.prepare('UPDATE account_actions SET attempts=attempts+1 WHERE id=?').run(row.id);return proof;}
     const changedAt=new Date().toISOString();
     db.prepare('UPDATE accounts SET password=?,salt=?,auth_version=auth_version+1 WHERE id=?').run(encoded,salt,row.account);
     db.prepare('UPDATE sessions SET revoked_at=? WHERE account=? AND revoked_at IS NULL').run(changedAt,row.account);
     db.prepare('UPDATE account_actions SET used_at=? WHERE account=? AND used_at IS NULL').run(changedAt,row.account);
     if(requestHash)db.prepare('UPDATE account_actions SET reset_request_hash=? WHERE id=?').run(requestHash,row.id);
     onReset?.(row.email);
     expire();authAudit(db,row.account,'password.reset',row.id);
     return resetComplete;
    });
    if(!result)return confirmResetRetry(b.token,requestHash,b.newPassword);
    if(result.denied)throw new DomainError(result.denied,result.message);
    return result;
   }
   throw new DomainError(404,'Not found');
  },
  async privateRoute(req,url,claims){const config=mailConfig(),session=activeSession(db,claims);expire();const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(session.account);
   if(url.pathname==='/email/status'&&req.method==='GET')return{email:user.email,verified:Boolean(user.email_verified),source:user.email_verification_source,deliveryMode:config.mode,ready:config.ready};
   if(url.pathname==='/email/request'&&req.method==='POST'){requireMail(config);return tx(()=>{activeSession(db,claims);if(user.email_verified)return{status:'already_confirmed',deliveryMode:config.mode};if(!allowed(user.email,'verify'))throw new DomainError(429,'Wait at least a minute. You can request up to three links per hour.');issue(user,'verify',config);return{status:'queued',deliveryMode:config.mode};});}
   throw new DomainError(404,'Not found');
  }
 };
}

import {randomBytes,randomUUID,createCipheriv,createDecipheriv} from 'node:crypto';
import {DomainError} from './domain.mjs';
export function initMail(db){db.exec(`CREATE TABLE IF NOT EXISTS account_actions(id TEXT PRIMARY KEY,token_hash TEXT UNIQUE NOT NULL,account TEXT NOT NULL,purpose TEXT NOT NULL,auth_version INTEGER NOT NULL,expires_at INTEGER NOT NULL,used_at TEXT,attempts INTEGER NOT NULL DEFAULT 0,reset_request_hash TEXT);
CREATE TABLE IF NOT EXISTS auth_mail(id TEXT PRIMARY KEY,action_id TEXT NOT NULL,payload TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,last_error TEXT,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS auth_mail_ready ON auth_mail(status,next_attempt);
CREATE TABLE IF NOT EXISTS action_requests(request_key TEXT PRIMARY KEY,window_at INTEGER NOT NULL,last_at INTEGER NOT NULL,requests INTEGER NOT NULL);`);
 if(!db.prepare('PRAGMA table_info(account_actions)').all().some(column=>column.name==='reset_request_hash')){
  db.exec('ALTER TABLE account_actions ADD COLUMN reset_request_hash TEXT');
 }
}
export function mailConfig(env=process.env){
 const mode=env.AUTH_EMAIL_MODE||'disabled',key=env.AUTH_EMAIL_KEY||'',base=env.AUTH_PUBLIC_URL||'',from=env.AUTH_EMAIL_FROM||'';let origin='';
 try{const url=new URL(base);if(url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error();if(mode==='resend'?url.protocol!=='https:':!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error();origin=url.origin;}catch{}
 const ready=['local','resend'].includes(mode)&&/^[a-fA-F0-9]{64}$/.test(key)&&Boolean(origin)&&(mode!=='resend'||Boolean(env.RESEND_API_KEY&&from.includes('@')&&!/[\r\n]/.test(from)&&from.length<=254));
 return{mode,ready,key,origin,from,apiKey:env.RESEND_API_KEY||''};
}
export function requireMail(config){if(!config.ready)throw new DomainError(503,'Email delivery is not configured. Contact the server operator.');}
export function encryptMail(id,value,config){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(config.key,'hex'),iv);cipher.setAAD(Buffer.from('auth-mail:'+id));const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return[iv,cipher.getAuthTag(),data].map(b=>b.toString('base64url')).join('.');}
export function decryptMail(id,value,config){try{const parts=value.split('.');if(parts.length!==3)throw Error();const [iv,tag,data]=parts.map(b=>Buffer.from(b,'base64url'));if(iv.length!==12||tag.length!==16)throw Error();const decipher=createDecipheriv('aes-256-gcm',Buffer.from(config.key,'hex'),iv);decipher.setAAD(Buffer.from('auth-mail:'+id));decipher.setAuthTag(tag);return JSON.parse(Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8'));}catch{throw new Error('mail_decryption_failed');}}
export function queueMail(db,action,email,token,config){const id=randomUUID(),link=config.origin+'/#'+new URLSearchParams({'account-action':action.purpose,token}),subject=action.purpose==='verify'?'Confirm your Solace email':'Reset your Solace password',text=`${subject}\n\n${link}\n\nThis link expires in 15 minutes and works once. If you did not request it, ignore this message. Solace never asks you to share your password or authenticator codes.`;db.prepare('INSERT INTO auth_mail(id,action_id,payload,mode,status,created_at) VALUES(?,?,?,?,?,?)').run(id,action.id,encryptMail(id,{to:email,subject,text},config),config.mode,config.mode==='local'?'local':'pending',new Date().toISOString());return id;}
export async function resendMail(payload,config,id){const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+config.apiKey,'Content-Type':'application/json','Idempotency-Key':'solace-auth/'+id},body:JSON.stringify({from:config.from,to:[payload.to],subject:payload.subject,text:payload.text}),signal:AbortSignal.timeout(8000)});if(!r.ok){const e=new Error('provider_http_'+r.status);e.retryable=r.status===429||r.status>=500;throw e;}}
export async function processMail(db,config,send=resendMail){
 requireMail(config);if(config.mode!=='resend')throw new Error('Live mail worker requires resend mode');let row;const now=Math.floor(Date.now()/1000),lease=randomUUID();
 db.exec('BEGIN IMMEDIATE');try{
  // Cancel expired, superseded or consumed action messages before delivery.
  db.prepare("UPDATE auth_mail SET status='expired',payload='',lease=NULL WHERE status IN ('pending','sending','local') AND action_id IN (SELECT t.id FROM account_actions t JOIN accounts a ON a.id=t.account WHERE t.expires_at<=? OR t.used_at IS NOT NULL OR t.auth_version<>a.auth_version)").run(now);
  row=db.prepare("SELECT * FROM auth_mail WHERE mode='resend' AND attempts<5 AND ((status='pending' AND next_attempt<=?) OR (status='sending' AND lease_until<=?)) ORDER BY created_at,id LIMIT 1").get(now,now);
  if(row)db.prepare("UPDATE auth_mail SET status='sending',lease=?,lease_until=?,attempts=attempts+1 WHERE id=?").run(lease,now+60,row.id);
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}if(!row)return{processed:false};
 try{await send(decryptMail(row.id,row.payload,config),config,row.id);db.prepare("UPDATE auth_mail SET status='accepted',payload='',lease=NULL,last_error=NULL WHERE id=? AND lease=?").run(row.id,lease);return{processed:true,status:'accepted'};}
 catch(e){const retry=e.retryable!==false&&row.attempts+1<5;db.prepare('UPDATE auth_mail SET status=?,payload=CASE WHEN ? THEN payload ELSE ? END,lease=NULL,next_attempt=?,last_error=? WHERE id=? AND lease=?').run(retry?'pending':'failed',Number(retry),'',now+Math.min(30*2**row.attempts,480),/^provider_http_\d{3}$/.test(e.message)?e.message:'mail_delivery_failed',row.id,lease);return{processed:true,status:retry?'retrying':'failed'};}
}

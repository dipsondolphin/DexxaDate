import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
export function notificationMailConfig(env=process.env){const mode=env.NOTIFICATION_EMAIL_MODE||'disabled',key=env.NOTIFICATION_ENCRYPTION_KEY||'',from=env.NOTIFICATION_EMAIL_FROM||'',apiKey=env.RESEND_NOTIFICATION_KEY||'';let origin='';try{const u=new URL(env.NOTIFICATION_PUBLIC_URL||'');if(!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname==='/'&&(u.protocol==='https:'||mode==='local'&&u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))origin=u.origin;}catch{}const ready=Boolean(/^[a-fA-F0-9]{64}$/.test(key)&&origin&&(mode==='local'||mode==='resend'&&env.NOTIFICATION_LIVE_ENABLED==='true'&&apiKey&&from.includes('@')&&!/[\r\n]/.test(from)&&from.length<=254));return{mode,key,origin,from,apiKey,ready};}
export function initNotificationMail(db){db.exec(`CREATE TABLE IF NOT EXISTS notification_mail_receipts(id TEXT PRIMARY KEY,account TEXT NOT NULL,category TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,email_hash TEXT NOT NULL,provider_id TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',retry_at INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS notification_mail_payloads(id TEXT PRIMARY KEY,account TEXT NOT NULL,payload BLOB NOT NULL,expires_at INTEGER NOT NULL);`);
 db.exec('BEGIN IMMEDIATE');
 try{
  if(!db.prepare('PRAGMA table_info(notification_mail_receipts)').all().some(column=>column.name==='retry_at')){
   db.exec('ALTER TABLE notification_mail_receipts ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('COMMIT');
 }catch(cause){db.exec('ROLLBACK');throw cause;}
}
export function sealNotification(id,account,value,key){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);c.setAAD(Buffer.from('solace-notification-v1|'+id+'|'+account));return Buffer.concat([iv,c.update(JSON.stringify(value),'utf8'),c.final(),c.getAuthTag()]);}
export function openNotification(row,key=process.env.NOTIFICATION_ENCRYPTION_KEY){const b=Buffer.from(row.payload),d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(0,12));d.setAAD(Buffer.from('solace-notification-v1|'+row.id+'|'+row.account));d.setAuthTag(b.subarray(-16));return JSON.parse(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]).toString('utf8'));}
export const notificationPreview=value=>({subject:value.subject,text:value.text});

import {DomainError} from './domain.mjs';
export const notificationNotice='notification-choices-2026-11-06';
export const notificationTTL=20*3600000;
export const notificationAttemptLimit=6;
const receiptRecoveryGrace=3600000;
export const notificationCategory=kind=>kind==='message'?'messages':['journey','interest','connection'].includes(kind)?'connections':kind==='support'?'support':['report','date_safety'].includes(kind)?'safety':'staff';
export const categorySQL="CASE kind WHEN 'message' THEN 'messages' WHEN 'journey' THEN 'connections' WHEN 'interest' THEN 'connections' WHEN 'connection' THEN 'connections' WHEN 'support' THEN 'support' WHEN 'report' THEN 'safety' WHEN 'date_safety' THEN 'safety' ELSE 'staff' END";
export const notificationDefaults={messageAlerts:true,connectionAlerts:true,emailEnabled:false,emailMessages:false,emailConnections:false,emailSupport:false,emailSafety:false,quietEnabled:false,quietStart:1320,quietEnd:420,timeZone:'UTC',version:0};
export function initNotifications(db){db.exec(`
 CREATE TABLE IF NOT EXISTS notification_preferences(account TEXT PRIMARY KEY,message_alerts INTEGER NOT NULL,connection_alerts INTEGER NOT NULL,email_enabled INTEGER NOT NULL,email_messages INTEGER NOT NULL,email_connections INTEGER NOT NULL,email_support INTEGER NOT NULL,email_safety INTEGER NOT NULL,quiet_enabled INTEGER NOT NULL,quiet_start INTEGER NOT NULL,quiet_end INTEGER NOT NULL,time_zone TEXT NOT NULL,version INTEGER NOT NULL,notice_version TEXT NOT NULL,updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS notification_preference_events(account TEXT NOT NULL,version INTEGER NOT NULL,choices TEXT NOT NULL,notice_version TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(account,version));
 CREATE TABLE IF NOT EXISTS notification_outbox(id TEXT PRIMARY KEY,notification_id INTEGER UNIQUE NOT NULL,account TEXT NOT NULL,category TEXT NOT NULL,reference TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,lease_hash TEXT NOT NULL DEFAULT '',lease_until INTEGER NOT NULL DEFAULT 0,cancel_requested INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,handoff_uncertain INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS notification_jobs_ready ON notification_outbox(status,next_attempt,lease_until);
 CREATE INDEX IF NOT EXISTS notification_jobs_owner ON notification_outbox(account,created_at);
 CREATE INDEX IF NOT EXISTS notification_jobs_grouping ON notification_outbox(account,category,reference,created_at);
 CREATE INDEX IF NOT EXISTS notification_jobs_age ON notification_outbox(created_at);
 CREATE TABLE IF NOT EXISTS notification_worker_health(id INTEGER PRIMARY KEY CHECK(id=1),last_seen_at INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS notification_enqueue AFTER INSERT ON notifications WHEN NEW.kind IN ('message','journey','interest','connection','support','report') BEGIN
 INSERT INTO notification_outbox(id,notification_id,account,category,reference,created_at,expires_at,updated_at)
 SELECT lower(hex(randomblob(16))),NEW.id,NEW.account,CASE NEW.kind WHEN 'message' THEN 'messages' WHEN 'support' THEN 'support' WHEN 'report' THEN 'safety' ELSE 'connections' END,NEW.reference,cast(unixepoch('subsec')*1000 AS INTEGER),cast(unixepoch('subsec')*1000 AS INTEGER)+72000000,cast(unixepoch('subsec')*1000 AS INTEGER)
 FROM notification_preferences p WHERE p.account=NEW.account AND p.email_enabled=1 AND CASE NEW.kind WHEN 'message' THEN p.email_messages WHEN 'support' THEN p.email_support WHEN 'report' THEN p.email_safety ELSE p.email_connections END=1
 AND (SELECT count(*) FROM notification_outbox WHERE status IN ('queued','retry','leased','blocked'))<1000
 AND (SELECT count(*) FROM notification_outbox WHERE account=NEW.account AND created_at>cast(unixepoch('subsec')*1000 AS INTEGER)-3600000)<10
 AND (SELECT count(*) FROM notification_outbox WHERE account=NEW.account AND created_at>cast(unixepoch('subsec')*1000 AS INTEGER)-86400000)<40
 AND (NEW.kind<>'message' OR NOT EXISTS(SELECT 1 FROM notification_outbox o WHERE o.account=NEW.account AND o.category='messages' AND o.reference=NEW.reference AND o.created_at>cast(unixepoch('subsec')*1000 AS INTEGER)-900000));
 END;
`);db.exec('BEGIN IMMEDIATE');try{
 const upgraded=!db.prepare('PRAGMA table_info(notification_outbox)').all().some(column=>column.name==='handoff_uncertain');
 if(upgraded){
  db.exec('ALTER TABLE notification_outbox ADD COLUMN handoff_uncertain INTEGER NOT NULL DEFAULT 0');
  db.exec('DROP TRIGGER IF EXISTS notification_read_cancel');
 }
 db.exec(`
 CREATE TRIGGER IF NOT EXISTS notification_read_cancel AFTER UPDATE OF read_at ON notifications WHEN OLD.read_at IS NULL AND NEW.read_at IS NOT NULL BEGIN
 UPDATE notification_outbox SET cancel_requested=1,
  status=CASE WHEN status='leased' THEN status WHEN handoff_uncertain=1 THEN 'failed' ELSE 'cancelled' END,
  last_error=CASE WHEN status<>'leased' AND handoff_uncertain=1 THEN 'handoff_unconfirmed' ELSE 'already_read' END,
  updated_at=cast(unixepoch('subsec')*1000 AS INTEGER)
 WHERE notification_id=NEW.id AND status IN ('queued','retry','blocked','leased');
 END;`);
 db.exec('COMMIT');
 }catch(cause){db.exec('ROLLBACK');throw cause;}
}
export function notificationSettings(db,account){const r=db.prepare('SELECT * FROM notification_preferences WHERE account=?').get(account);return r?{messageAlerts:Boolean(r.message_alerts),connectionAlerts:Boolean(r.connection_alerts),emailEnabled:Boolean(r.email_enabled),emailMessages:Boolean(r.email_messages),emailConnections:Boolean(r.email_connections),emailSupport:Boolean(r.email_support),emailSafety:Boolean(r.email_safety),quietEnabled:Boolean(r.quiet_enabled),quietStart:r.quiet_start,quietEnd:r.quiet_end,timeZone:r.time_zone,version:r.version}: {...notificationDefaults};}
export function validateNotificationChoices(b){for(const key of ['messageAlerts','connectionAlerts','emailEnabled','emailMessages','emailConnections','emailSupport','emailSafety','quietEnabled'])if(typeof b[key]!=='boolean')throw new DomainError(400,'Explicit notification choices are required');if(Object.keys(b).some(k=>![...Object.keys(notificationDefaults),'noticeVersion','consent'].includes(k))||!Number.isSafeInteger(b.version)||b.version<0||![b.quietStart,b.quietEnd].every(v=>Number.isInteger(v)&&v>=0&&v<1440)||b.quietEnabled&&b.quietStart===b.quietEnd||typeof b.timeZone!=='string'||b.timeZone.length>100)throw new DomainError(400,'Choose valid quiet hours, time zone and current version');try{new Intl.DateTimeFormat('en',{timeZone:b.timeZone}).format();}catch{throw new DomainError(400,'Choose a recognized time zone');}if(b.emailEnabled&&(b.consent!==true||b.noticeVersion!==notificationNotice))throw new DomainError(400,'Confirm the current optional email notice');return Object.fromEntries(Object.keys(notificationDefaults).map(k=>[k,b[k]]));}
export function inQuietHours(p,now=Date.now()){if(!p.quietEnabled)return false;const parts=new Intl.DateTimeFormat('en-GB',{timeZone:p.timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now),minute=Number(parts.find(p=>p.type==='hour').value)*60+Number(parts.find(p=>p.type==='minute').value);return p.quietStart<p.quietEnd?minute>=p.quietStart&&minute<p.quietEnd:minute>=p.quietStart||minute<p.quietEnd;}
export function emailAllowed(p,category){return p.emailEnabled&&Boolean(p[{messages:'emailMessages',connections:'emailConnections',support:'emailSupport',safety:'emailSafety'}[category]]);}
export function deliveryView(r){return{id:r.id,category:r.category,status:r.status,attempts:r.attempts,nextAttempt:r.next_attempt||null,createdAt:r.created_at,expiresAt:r.expires_at,reason:r.last_error,cancelRequested:Boolean(r.cancel_requested)};}
export function expireNotificationJobs(db,now=Date.now()){
 db.prepare(`UPDATE notification_outbox
  SET status=CASE WHEN attempts>0 THEN 'failed' ELSE 'cancelled' END,
   lease_hash='',lease_until=0,next_attempt=0,
   last_error=CASE WHEN handoff_uncertain=1 THEN 'handoff_unconfirmed' WHEN attempts>0 THEN 'delivery_window_ended' ELSE 'expired' END,updated_at=?
  WHERE expires_at<=? AND status IN ('queued','retry','blocked')`).run(now,now);
 // Expired leases can still have a recorded receipt. Leave them for the worker during the recovery window.
 db.prepare(`UPDATE notification_outbox
  SET status='failed',lease_hash='',lease_until=0,next_attempt=0,last_error='handoff_unconfirmed',updated_at=?
  WHERE status='leased' AND lease_until<=? AND expires_at<=?`).run(now,now,now-receiptRecoveryGrace);
 db.prepare('DELETE FROM notification_outbox WHERE created_at<?').run(now-30*86400000);
}

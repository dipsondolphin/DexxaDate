import {fraudReview} from './fraud-review.mjs';
import {initNotifications,notificationSettings,notificationCategory,categorySQL} from './notification-store.mjs';
import {randomUUID} from 'node:crypto';
import {checkAccountSession,json} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {supportThreads} from './support-threads.mjs';
import {supportQueue} from './support-queue.mjs';

export function operations(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS staff_members(account TEXT PRIMARY KEY,role TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS support_tickets(id TEXT PRIMARY KEY,account TEXT NOT NULL,category TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',reply TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS tickets_account ON support_tickets(account,created_at);
 CREATE TABLE IF NOT EXISTS operations_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT NOT NULL,role TEXT NOT NULL,event TEXT NOT NULL,reference TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL);`);
 if(!db.prepare('PRAGMA table_info(reports)').all().some(c=>c.name==='version'))db.exec('ALTER TABLE reports ADD COLUMN version INTEGER NOT NULL DEFAULT 0');
 for(const table of ['reports','support_tickets'])for(const [column,type]of [['assigned_to',"TEXT NOT NULL DEFAULT ''"],['priority',"TEXT NOT NULL DEFAULT 'normal'"],['escalated','INTEGER NOT NULL DEFAULT 0']])if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
 db.exec(`CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,event_key TEXT NOT NULL,kind TEXT NOT NULL,reference TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL,read_at TEXT,UNIQUE(account,event_key));
 CREATE INDEX IF NOT EXISTS notifications_account ON notifications(account,id);
 CREATE INDEX IF NOT EXISTS notifications_unread ON notifications(account,read_at);`);
 initNotifications(db);
 function notify(account,event,kind,reference,title,body){db.prepare('INSERT OR IGNORE INTO notifications(account,event_key,kind,reference,title,body,created_at) VALUES(?,?,?,?,?,?,?)').run(account,event,kind,reference,title,body,new Date().toISOString());}
 function staff(a,roles){const s=!a.scope&&db.prepare('SELECT role FROM staff_members WHERE account=?').get(a.sub);if(!s||!roles.includes(s.role))throw new DomainError(403,'Restricted to authorized staff');if(!a.mfaEnabled||a.mfaMethod!=='totp')throw new DomainError(403,'Staff access requires authenticator MFA. Open Account security to enroll, then sign in with an authenticator code.');return s.role;}
 const all=['global_admin','admin','support','security'], reviewers=['global_admin','admin','security'];
 function audit(a,role,event,id,note=''){db.prepare('INSERT INTO operations_audit(actor,role,event,reference,note,created_at) VALUES(?,?,?,?,?,?)').run(a.sub,role,event,id,note,new Date().toISOString());}
 function tx(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
 function text(v,min,max){if(typeof v!=='string'||v.trim().length<min||v.length>max)throw new DomainError(400,`Text must contain ${min}–${max} characters`);return v.trim();}
 const fraud=fraudReview(db,{
  source:'reports',transaction:tx,
  authorize:async req=>staff(await checkAccountSession(req),reviewers),
  audit:(a,role,event,row,note)=>audit(a,role,event,row?.reference??'fraud-queue',note),
 });
 const threads=supportThreads(db,{tx,staff,audit,notify});
 const searchTickets=supportQueue(db);
 function notificationCounts(account){
  const pref=notificationSettings(db,account);
  const counts=db.prepare(`SELECT ${categorySQL} AS category,count(*) AS n FROM notifications WHERE account=? AND read_at IS NULL GROUP BY category`).all(account);
  const categoryUnread=Object.fromEntries(counts.map(row=>[row.category,row.n]));
  const totalUnread=counts.reduce((total,row)=>total+row.n,0);
  return{pref,totalUnread,categoryUnread,unread:totalUnread-(pref.messageAlerts?0:categoryUnread.messages||0)-(pref.connectionAlerts?0:categoryUnread.connections||0)};
 }
 return async(req,url,a)=>{
  const p=url.pathname;
  if((p==='/notifications'||p.startsWith('/notifications/'))&&a.scope)throw new DomainError(403,'An account session is required');
  const thread=threads.match(p);
  if(thread)return threads.route(req,url,a,thread);
  if(p==='/support/tickets'&&a.scope)throw new DomainError(403,'An account session is required');
  if(p==='/support/tickets/search'||p==='/staff/tickets/search'){
   if(a.scope)throw new DomainError(403,'An account session is required');
   if(req.method!=='POST')throw new DomainError(405,'Method not allowed');
   const staffView=p.startsWith('/staff/'),roles=['global_admin','admin','support'];
   if(staffView)staff(a,roles);
   const input=await json(req),current=await checkAccountSession(req);
   const role=staffView?staff(current,roles):null;
   const result=searchTickets(input,current.sub,staffView);
   if(role)audit(current,role,'tickets.searched','queue');
   return result;
  }
  if(p==='/staff/fraud'||p.startsWith('/staff/fraud/'))return fraud(req,url,a,'/staff/fraud');
  if(p==='/notifications/summary'&&req.method==='GET'){
   const {unread,totalUnread,categoryUnread}=notificationCounts(a.sub);return{unread,totalUnread,categoryUnread};
  }
  if(p==='/notifications'&&req.method==='GET'){
   const before=url.searchParams.get('before'),unread=url.searchParams.get('unread'),category=url.searchParams.get('category');
   if(category&&!['messages','connections','support','safety','staff'].includes(category))throw new DomainError(400,'Invalid notification category');
   if(before!==null&&!/^[1-9]\d{0,14}$/.test(before)||unread!==null&&!['0','1'].includes(unread))throw new DomainError(400,'Invalid notification filter');
   const items=db.prepare(`SELECT id,kind,reference,title,body,created_at,read_at FROM notifications WHERE account=? AND id<? ${unread==='1'?'AND read_at IS NULL':''} ${category?'AND ('+categorySQL+')=?':''} ORDER BY id DESC LIMIT 31`).all(...[a.sub,before?Number(before):Number.MAX_SAFE_INTEGER,...(category?[category]:[])]),more=items.length>30;
   const {pref,unread:unreadAlerts,totalUnread,categoryUnread}=notificationCounts(a.sub);
   const silent=kind=>kind==='message'&&!pref.messageAlerts||['journey','interest','connection'].includes(kind)&&!pref.connectionAlerts;
   return{items:items.slice(0,30).map(r=>({...r,category:notificationCategory(r.kind),silent:silent(r.kind)})),
    nextCursor:more?String(items[29].id):null,totalUnread,unread:unreadAlerts,categoryUnread};
  }
  const read=p.match(/^\/notifications\/([1-9]\d{0,14})\/read$/);
  if(read&&req.method==='PATCH'){const result=db.prepare('UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND account=?').run(new Date().toISOString(),Number(read[1]),a.sub);if(!result.changes)throw new DomainError(404,'Notification not found');return{status:'read'};}
  if(p==='/notifications/read-all'&&req.method==='POST'){const b=await json(req);if(!Number.isSafeInteger(b.through)||b.through<1)throw new DomainError(400,'Last seen notification ID required');if(b.category!==undefined&&!['messages','connections','support','safety','staff'].includes(b.category))throw new DomainError(400,'Invalid notification category');db.prepare('UPDATE notifications SET read_at=? WHERE account=? AND read_at IS NULL AND id<=?'+(b.category?' AND ('+categorySQL+')=?':'')).run(...[new Date().toISOString(),a.sub,b.through,...(b.category?[b.category]:[])]);return{status:'read'};}
  if(p==='/support/tickets'&&req.method==='GET')return db.prepare('SELECT id,category,subject,body,status,reply,created_at,updated_at FROM support_tickets WHERE account=? ORDER BY created_at DESC LIMIT 100').all(a.sub);
  if(p==='/support/tickets'&&req.method==='POST'){
   const b=await json(req);if(!['account','billing','technical','safety','other'].includes(b.category))throw new DomainError(400,'Choose a support category');
   const subject=text(b.subject,3,120),body=text(b.body,10,2000);
   return tx(()=>{if(db.prepare('SELECT count(*) AS n FROM support_tickets WHERE account=? AND created_at>?').get(a.sub,new Date(Date.now()-3600000).toISOString()).n>=5)throw new DomainError(429,'You can open up to five tickets per hour');const id=randomUUID(),now=new Date().toISOString();db.prepare('INSERT INTO support_tickets(id,account,category,subject,body,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(id,a.sub,b.category,subject,body,now,now);notify(a.sub,`ticket.${id}.created`,'support',id,'Support request received','Your request was stored. Open Support to see its status.');return{id,status:'open'};});
  }
  if(!p.startsWith('/staff/'))throw new DomainError(404,'Not found');
  if(p==='/staff/me'&&req.method==='GET')return{role:staff(a,all),account:a.sub};
  if(p==='/staff/referral-context'&&req.method==='GET')return{role:staff(a,reviewers)};
  if(p==='/staff/billing-context'&&req.method==='GET')return{role:staff(a,['global_admin','admin','support'])};
  if(p==='/staff/identity-context'&&req.method==='GET'){const role=staff(a,reviewers),account=url.searchParams.get('account');return{role,targetIsStaff:Boolean(account&&db.prepare('SELECT 1 FROM staff_members WHERE account=?').get(account))};}
  if(p==='/staff/moderation-context'&&req.method==='GET'){
   const role=staff(a,reviewers),id=url.searchParams.get('report');if(!id)return{role};
   const report=db.prepare('SELECT id,subject,status,assigned_to FROM reports WHERE id=?').get(id);if(!report)throw new DomainError(404,'Report not found');
   return{role,report,targetIsStaff:Boolean(db.prepare('SELECT 1 FROM staff_members WHERE account=?').get(report.subject))};
  }
  if(p==='/staff/reviewers'&&req.method==='GET'){staff(a,all);const kind=url.searchParams.get('kind');if(!['reports','tickets'].includes(kind))throw new DomainError(400,'Case kind required');staff(a,kind==='reports'?reviewers:['global_admin','admin','support']);return db.prepare(`SELECT account,role FROM staff_members WHERE role IN (${(kind==='reports'?reviewers:['global_admin','admin','support']).map(()=>'?').join(',')}) ORDER BY role,account`).all(...(kind==='reports'?reviewers:['global_admin','admin','support']));}
  if(p==='/staff/reports'&&req.method==='GET'){const role=staff(a,reviewers);audit(a,role,'reports.viewed','queue');return db.prepare('SELECT * FROM reports ORDER BY created_at DESC LIMIT 100').all();}
  if(p==='/staff/tickets'&&req.method==='GET'){const role=staff(a,['global_admin','admin','support']);audit(a,role,'tickets.viewed','queue');return db.prepare('SELECT * FROM support_tickets ORDER BY updated_at DESC LIMIT 100').all();}
  if(p==='/staff/audit'&&req.method==='GET'){staff(a,['global_admin']);return db.prepare('SELECT * FROM operations_audit ORDER BY id DESC LIMIT 100').all();}
  const workflow=p.match(/^\/staff\/(reports|tickets)\/([a-zA-Z0-9-]+)\/workflow$/);
  if(workflow&&req.method==='PATCH'){
   const kind=workflow[1],id=workflow[2],roles=kind==='reports'?reviewers:['global_admin','admin','support'],role=staff(a,roles),b=await json(req),note=text(b.note,5,1000);
   if(!Number.isInteger(b.version)||b.version<0||typeof b.assignedTo!=='string'||b.assignedTo.length>128||!['normal','high','urgent'].includes(b.priority)||typeof b.escalated!=='boolean')throw new DomainError(400,'Valid assignment, priority, escalation and version required');
   return tx(()=>{const table=kind==='reports'?'reports':'support_tickets',row=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);if(!row)throw new DomainError(404,'Record not found');if(row.version!==b.version)throw new DomainError(409,'Record changed. Refresh before saving.');
    if(!['global_admin','admin'].includes(role)&&!(b.assignedTo===a.sub&&(!row.assigned_to||row.assigned_to===a.sub)||b.assignedTo===''&&row.assigned_to===a.sub))throw new DomainError(403,'You can claim unassigned cases or release your own cases');
    if(b.assignedTo){const assigned=db.prepare('SELECT role FROM staff_members WHERE account=?').get(b.assignedTo);if(!assigned||!roles.includes(assigned.role))throw new DomainError(400,'Assignee must have access to this case type');}
    db.prepare(`UPDATE ${table} SET assigned_to=?,priority=?,escalated=?,version=version+1 WHERE id=?`).run(b.assignedTo,b.priority,Number(b.escalated),id);audit(a,role,`${kind}.workflow`,id,JSON.stringify({note,assignedTo:b.assignedTo,priority:b.priority,escalated:b.escalated}));
    if(b.assignedTo&&b.assignedTo!==row.assigned_to)notify(b.assignedTo,`${kind}.${id}.assigned.${row.version+1}`,'staff',id,'A case was assigned to you','Open the staff workspace to review your assigned cases.');
    return{version:row.version+1};});
  }
  const match=p.match(/^\/staff\/(reports|tickets)\/([a-zA-Z0-9-]+)$/);
  if(match&&req.method==='PATCH'){
   const kind=match[1],id=match[2],roles=kind==='reports'?reviewers:['global_admin','admin','support'];
   staff(a,roles);
   const b=await json(req);
   const note=text(b.note,5,1000);if(!Number.isInteger(b.version)||b.version<0)throw new DomainError(400,'Record version required');
   if(!(kind==='reports'?['received','reviewing','resolved','dismissed']:['open','in_progress','resolved']).includes(b.status))throw new DomainError(400,'Invalid status');
   const reply=kind==='tickets'&&b.reply!==undefined?text(b.reply,0,2000):null;
   const current=kind==='tickets'?await checkAccountSession(req):a;
   return tx(()=>{const role=staff(current,roles),table=kind==='reports'?'reports':'support_tickets',row=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);if(!row)throw new DomainError(404,'Record not found');if(row.version!==b.version)throw new DomainError(409,'Record changed. Refresh before saving.');
    if(row.assigned_to&&row.assigned_to!==a.sub&&!['global_admin','admin'].includes(role))throw new DomainError(403,'This case is assigned to another reviewer');
    if(kind==='reports')db.prepare('UPDATE reports SET status=?,version=version+1 WHERE id=?').run(b.status,id);
    else{const now=new Date().toISOString();db.prepare('UPDATE support_tickets SET status=?,reply=?,version=version+1,updated_at=? WHERE id=?').run(b.status,reply??row.reply,now,id);
     if(reply&&row.reply!==reply)threads.appendStaffReply(row,reply,now);}
    audit(a,role,`${kind}.updated`,id,note);
    if(row.status!==b.status||kind==='tickets'&&reply!==null&&row.reply!==reply)notify(kind==='reports'?row.reporter:row.account,`${kind}.${id}.updated.${row.version+1}`,kind==='reports'?'report':'support',id,kind==='reports'?'Your report was updated':'Your support request was updated',kind==='reports'?'Open Safety controls to see the current report status.':'Open Support to see the latest status and response.');
    return{status:b.status,version:row.version+1};});
  }
  throw new DomainError(404,'Not found');
 };
}

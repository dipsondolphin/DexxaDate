import {dateSafety} from './date-safety.mjs';
import {notificationDelivery} from './notification-delivery.mjs';
import {chatPhotos} from './chat-photos.mjs';
import {voiceNotes} from './voice-notes.mjs';
import {calls} from './calls.mjs';
import {exportParticipant} from './export-participant.mjs';
import {domainErasure} from './erasure-domain.mjs';
import {internalPrivacyExport} from './privacy-export.mjs';
import {realtime} from './realtime.mjs';
import {messaging} from './messaging.mjs';
import {progression} from './progression.mjs';
import {operations} from './operations.mjs';
import {availableAccounts,requireAvailable} from './account-availability.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {serve,json,actor,sign,checkAccountSession} from './runtime.mjs';
import {DomainError,initiateInterest,canSend} from './domain.mjs';

const db=new DatabaseSync(process.env.DB_PATH||'relationships.sqlite');
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS connections(id TEXT PRIMARY KEY,initiator TEXT NOT NULL,recipient TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',started INTEGER NOT NULL DEFAULT 0,UNIQUE(initiator,recipient));
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,connection_id TEXT NOT NULL,sender TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(connection_id,created_at,id);
CREATE TABLE IF NOT EXISTS blocks(actor TEXT NOT NULL,subject TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(actor,subject),CHECK(actor<>subject));
CREATE INDEX IF NOT EXISTS blocks_subject ON blocks(subject,actor);
CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,reporter TEXT NOT NULL,subject TEXT NOT NULL,connection_id TEXT NOT NULL,reason TEXT NOT NULL,details TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'received',created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS reports_reporter ON reports(reporter,created_at);
CREATE TABLE IF NOT EXISTS safety_audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,event TEXT NOT NULL,subject TEXT NOT NULL,created_at TEXT NOT NULL);`);

function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}}
function audit(actor,event,subject){db.prepare('INSERT INTO safety_audit VALUES(?,?,?,?,?)').run(randomUUID(),actor,event,subject,new Date().toISOString());}
function blocked(first,second){return Boolean(db.prepare('SELECT 1 FROM blocks WHERE (actor=? AND subject=?) OR (actor=? AND subject=?)').get(first,second,second,first));}
function contact(id,account){const c=db.prepare('SELECT * FROM connections WHERE id=?').get(id);if(!c||![c.initiator,c.recipient].includes(account))throw new DomainError(404,'Connection not found');return c;}
function other(c,account){return c.initiator===account?c.recipient:c.initiator;}
function ensureOpen(c,account){if(blocked(account,other(c,account))||['closed','declined'].includes(c.status))throw new DomainError(403,'This connection is unavailable');}
function block(account,subject){const inserted=db.prepare('INSERT OR IGNORE INTO blocks VALUES(?,?,?)').run(account,subject,new Date().toISOString());db.prepare("UPDATE connections SET status='closed' WHERE (initiator=? AND recipient=?) OR (initiator=? AND recipient=?)").run(account,subject,subject,account);db.prepare("UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE kind='message' AND reference IN (SELECT id FROM connections WHERE (initiator=? AND recipient=?) OR (initiator=? AND recipient=?))").run(new Date().toISOString(),account,subject,subject,account);datePlans.removePair(account,subject);if(inserted.changes)audit(account,'member.blocked',subject);}
const reasons=new Set(['harassment','impersonation','financial-solicitation','romance-scam','inappropriate-content','other']);

const handleOperations=operations(db);
const deliveries=notificationDelivery(db,{transaction});
const datePlans=dateSafety(db,{transaction,blocked});
const handleProgression=progression(db,{contact,ensureOpen,transaction});
const conversations=messaging(db,{contact,ensureOpen,blocked,transaction});
const live=realtime(db,{contact,ensureOpen,transaction});
const photos=chatPhotos(db,{contact,ensureOpen,transaction,notify:live.notifyThread});
const voice=voiceNotes(db,{contact,ensureOpen,transaction,notify:live.notifyThread});
const phone=calls(db,{contact,ensureOpen,transaction,notify:live.notifyThread});
const handleExport=exportParticipant(db,'relationships');
const handleErasure=domainErasure(db,'relationships',{beforeErase:async account=>{deliveries.stopAccount(account);photos.stopAccount(account);voice.stopAccount(account);phone.stopAccount(account);live.stopAccount(account);}});
const memberConnection=(c,a,ready,name)=>({id:c.id,initiator:c.initiator,recipient:c.recipient,status:c.status,started:c.started,
 paused:Boolean(c.paused),memberName:name||null,available:ready,canAccept:ready&&c.status==='pending'&&c.recipient===a.sub});
async function memberConnections(rows,a){
 const candidates=rows.filter(c=>a.verified&&['pending','accepted'].includes(c.status)&&!blocked(a.sub,other(c,a.sub)));
 const ids=[...new Set(candidates.map(c=>other(c,a.sub)))];
 const available=await availableAccounts(ids,{verifiedOnly:true});let names=new Map();
 if(available.size)try{
  const response=await fetch((process.env.PROFILE_URL||'http://127.0.0.1:4103')+'/internal/member-labels',{method:'POST',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'relationship-service',scope:'relationships-display'})},
   body:JSON.stringify({ids:[...available]}),signal:AbortSignal.timeout(850)});
  if(response.ok)names=new Map((await response.json()).map(profile=>[profile.id,profile.name]));
 }catch{/* Names are optional when profile data is unavailable. */}
 return rows.map(row=>{const c=contact(row.id,a.sub),peer=other(c,a.sub);
  const ready=available.has(peer)&&['pending','accepted'].includes(c.status)&&!blocked(a.sub,peer);
  return memberConnection(c,a,ready,ready?names.get(peer):null);
 });
}
async function handle(req,url){
 const a=actor(req);
 if(url.pathname==='/date-safety'||url.pathname.startsWith('/date-safety/')||url.pathname==='/internal/date-safety/run')return datePlans.route(req,url,a);
 if(url.pathname==='/notification-preferences'||url.pathname.startsWith('/notification-deliveries')||url.pathname.startsWith('/internal/notifications/')||url.pathname.startsWith('/staff/notification-deliver'))return deliveries.route(req,url,a);
 if(/^\/connections\/[^/]+\/(photo-settings|photos)$/.test(url.pathname)||url.pathname.startsWith('/conversation-photos/')||url.pathname.startsWith('/staff/conversation-photos'))return photos.route(req,url,a);
 if(/^\/connections\/[^/]+\/(voice-settings|voice-notes)$/.test(url.pathname)||url.pathname.startsWith('/voice-notes/')||url.pathname.startsWith('/staff/voice-notes'))return voice.route(req,url,a);
 if(url.pathname==='/calls'||url.pathname.startsWith('/calls/')||/^\/connections\/[^/]+\/calls$/.test(url.pathname))return phone.route(req,url,a);
 if(['/events','/live-settings'].includes(url.pathname)||/^\/connections\/[^/]+\/(live|typing)$/.test(url.pathname))return live.route(req,url,a);
 if(url.pathname==='/internal/media-access'&&req.method==='POST'){
  if(a.scope!=='profile-media-access'||a.sub!=='profile-service'||typeof a.viewer!=='string'||typeof a.owner!=='string'||![a.viewer,a.owner].every(id=>/^[A-Za-z0-9_-]{1,128}$/.test(id)))throw new DomainError(403,'Scoped photo access check required');await json(req);
  return{blocked:blocked(a.viewer,a.owner),connected:Boolean(db.prepare("SELECT 1 FROM connections WHERE status='accepted' AND ((initiator=? AND recipient=?) OR (initiator=? AND recipient=?))").get(a.viewer,a.owner,a.owner,a.viewer))};
 }
 if(url.pathname.startsWith('/internal/privacy-export/'))return handleExport(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-erasure/'))return handleErasure(req,url,a);
 if(req.method==='GET'&&url.pathname==='/internal/privacy-export')return internalPrivacyExport(db,'relationships',a);
 const profileRoute=url.pathname.match(/^\/connections\/([^/]+)\/(profile|compatibility)$/);
 if(profileRoute&&req.method==='GET'){
  const c=contact(profileRoute[1],a.sub);ensureOpen(c,a.sub);
  const compare=profileRoute[2]==='compatibility';
  if(compare&&(!a.verified||c.status!=='accepted'||c.paused))throw new DomainError(404,'Shared comparison unavailable.');
  try{const r=await fetch((process.env.PROFILE_URL||'http://127.0.0.1:4103')+'/internal/connection-profile/'+encodeURIComponent(other(c,a.sub))+(compare?'?compare=1':''),{headers:{Authorization:'Bearer '+sign({sub:'relationship-service',scope:'connection-profile',viewer:a.sub})},signal:AbortSignal.timeout(1800)});if(!r.ok)throw new DomainError(r.status===404?404:503,'Shared profile unavailable');const result=await r.json();const current=contact(profileRoute[1],a.sub);ensureOpen(current,a.sub);if(compare&&(current.paused||current.status!=='accepted'))throw new DomainError(404,'Shared comparison unavailable.');return result;}catch(e){throw e.status?e:new DomainError(503,'Shared profile temporarily unavailable');}
 }
 if(/^\/connections\/[^/]+\/progression$/.test(url.pathname)){if(req.method!=='GET'){if(!a.verified)throw new DomainError(403,'Current identity verification is required for relationship progression');await requireAvailable(other(contact(url.pathname.split('/')[2],a.sub),a.sub));}return handleProgression(req,url,a);}
 if(url.pathname==='/conversations'||/^\/connections\/[^/]+\/(history|read|organization)$/.test(url.pathname))return conversations.route(req,url,a,live.notifyOwner);
 if(url.pathname.startsWith('/staff/')||url.pathname.startsWith('/notifications')||/^\/support\/tickets(?:\/search|\/[a-f0-9-]{36}\/messages)?$/.test(url.pathname))return handleOperations(req,url,a);
 if(req.method==='GET'&&url.pathname==='/connections'){
  if(a.scope)throw new DomainError(403,'An account session is required');
  if(url.searchParams.get('view')!=='member')return db.prepare('SELECT * FROM connections WHERE initiator=? OR recipient=? ORDER BY rowid DESC LIMIT 100').all(a.sub,a.sub);
  const before=url.searchParams.get('before');
  if(before!==null&&(!/^[1-9]\d{0,15}$/.test(before)||!Number.isSafeInteger(Number(before))))throw new DomainError(400,'Invalid connection cursor');
  const rows=db.prepare('SELECT rowid AS cursor,* FROM connections WHERE (initiator=? OR recipient=?) AND rowid<? ORDER BY rowid DESC LIMIT 31').all(a.sub,a.sub,before?Number(before):Number.MAX_SAFE_INTEGER);
  return{account:a.sub,items:await memberConnections(rows.slice(0,30),a),nextCursor:rows.length>30?String(rows[29].cursor):null};
 }
 const overview=url.pathname.match(/^\/connections\/([^/]+)\/overview$/);
 if(overview&&req.method==='GET'){
  if(a.scope)throw new DomainError(403,'An account session is required');
  const [connection]=await memberConnections([contact(overview[1],a.sub)],a);return{account:a.sub,connection};
 }
 if(url.pathname==='/connections/interest-status'&&req.method==='POST'){
  if(a.scope||!a.verified||a.gender!=='woman')throw new DomainError(403,'Verified woman account required');
  const {members}=await json(req);
  if(!Array.isArray(members)||members.length>40||members.some(id=>typeof id!=='string'||!id||id.length>128))throw new DomainError(400,'Choose up to 40 member references');
  const find=db.prepare('SELECT id,recipient,status FROM connections WHERE initiator=? AND recipient=?');
  return{items:[...new Set(members)].map(id=>find.get(a.sub,id)).filter(Boolean)};
 }
 if(req.method==='GET'&&url.pathname==='/blocks')return db.prepare('SELECT subject,created_at FROM blocks WHERE actor=? ORDER BY created_at DESC LIMIT 100').all(a.sub);
 if(req.method==='GET'&&url.pathname==='/reports')return db.prepare('SELECT id,connection_id,reason,status,created_at FROM reports WHERE reporter=? ORDER BY created_at DESC LIMIT 100').all(a.sub);
 if(req.method==='GET'&&url.pathname==='/internal/exclusions')return db.prepare('SELECT CASE WHEN actor=? THEN subject ELSE actor END AS id FROM blocks WHERE actor=? OR subject=?').all(a.sub,a.sub,a.sub).map(r=>r.id);
 const unblock=url.pathname.match(/^\/blocks\/([^/]+)$/);
 if(req.method==='DELETE'&&unblock){const subject=decodeURIComponent(unblock[1]);return transaction(()=>{const result=db.prepare('DELETE FROM blocks WHERE actor=? AND subject=?').run(a.sub,subject);if(result.changes)audit(a.sub,'member.unblocked',subject);return{status:'unblocked',connectionRestored:false};});}
 if(req.method==='POST'&&url.pathname==='/connections'){
  const b=await json(req);
  if(typeof b.recipient!=='string'||!b.recipient||b.recipient.length>128)throw new DomainError(400,'Recipient required');
  let target;
  try{const r=await fetch(`${process.env.PROFILE_URL||'http://127.0.0.1:4103'}/internal/profiles/${encodeURIComponent(b.recipient)}`,{headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(2000)});if(!r.ok)throw new DomainError(r.status===404?404:503,'Recipient unavailable');target=await r.json();}catch(e){throw e.status?e:new DomainError(503,'Profiles temporarily unavailable');}
  initiateInterest({id:a.sub,gender:a.gender,verified:a.verified,blocked:blocked(a.sub,target.id)},target);
  const prior=db.prepare('SELECT * FROM connections WHERE initiator=? AND recipient=?').get(a.sub,target.id);
  if(!prior&&target.discoverable===false)throw new DomainError(404,'Recipient unavailable');
  if(prior){if(['closed','declined'].includes(prior.status))throw new DomainError(409,'This connection cannot be reopened');return prior;}
  try{
   const response=await fetch(`${process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105'}/internal/consume`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'relationship-service',scope:'relationships',account:a.sub})},body:JSON.stringify({feature:'interest',references:[target.id]}),signal:AbortSignal.timeout(1200)});
   if(!response.ok)throw new Error();const allowance=await response.json();if(!allowance.allowed.includes(target.id))throw new DomainError(403,'Your daily first-interest limit is reached. It resets at 00:00 UTC.');
  }catch(e){if(e.status)throw e;throw new DomainError(503,'Interest allowance cannot be checked right now. Existing conversations and safety tools remain available.');}
  return transaction(()=>{
   const interest=initiateInterest({id:a.sub,gender:a.gender,verified:a.verified,blocked:blocked(a.sub,target.id)},target);
   const existing=db.prepare('SELECT * FROM connections WHERE initiator=? AND recipient=?').get(interest.initiator,interest.recipient);
   if(existing){if(['closed','declined'].includes(existing.status))throw new DomainError(409,'This connection cannot be reopened');return existing;}
   const id=randomUUID(),now=new Date().toISOString();db.prepare('INSERT INTO connections(id,initiator,recipient) VALUES(?,?,?)').run(id,interest.initiator,interest.recipient);db.prepare('INSERT INTO notifications(account,event_key,kind,reference,title,body,created_at) VALUES(?,?,?,?,?,?,?)').run(interest.recipient,'interest.'+id,'interest',id,'A thoughtful interest is waiting','Open Connections to choose whether to accept.',now);return contact(id,a.sub);
  });
 }
 const match=url.pathname.match(/^\/connections\/([^/]+)\/(accept|decline|close|block|report|messages)$/);
 if(!match)throw new DomainError(404,'Not found');
 const id=match[1],operation=match[2];
 let c=contact(id,a.sub);
 if(req.method==='GET'&&operation==='messages'){ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent required');return db.prepare('SELECT id,sender,body,created_at FROM messages WHERE connection_id=? ORDER BY created_at,id LIMIT 100').all(c.id);}
 if(req.method!=='POST')throw new DomainError(405,'Method not allowed');
 // Consume and validate the entire request before checking mutable permission state.
 const b=await json(req);
 if(['accept','messages'].includes(operation)){
  ensureOpen(c,a.sub);
  if(!a.verified)throw new DomainError(403,'Current identity verification is required to interact');
  await requireAvailable(other(c,a.sub));
  const fresh=await checkAccountSession(req);
  if(!fresh.verified)throw new DomainError(403,'Current identity verification is required to interact');
 }
 return transaction(()=>{
  c=contact(id,a.sub);const subject=other(c,a.sub);
  if(operation==='block'){block(a.sub,subject);return{status:'blocked'};}
  if(operation==='report'){
   if(!reasons.has(b.reason)||typeof b.details!=='string'||b.details.length>2000||('block' in b&&typeof b.block!=='boolean'))throw new DomainError(400,'Choose a valid reason and provide details up to 2000 characters');
   const count=db.prepare("SELECT count(*) AS n FROM reports WHERE reporter=? AND created_at>=?").get(a.sub,new Date(Date.now()-3600000).toISOString()).n;
   if(count>=10)throw new DomainError(429,'Report limit reached. Try again later.');
   const reportId=randomUUID();db.prepare('INSERT INTO reports(id,reporter,subject,connection_id,reason,details,created_at) VALUES(?,?,?,?,?,?,?)').run(reportId,a.sub,subject,id,b.reason,b.details.trim(),new Date().toISOString());audit(a.sub,'report.received',subject);
   if(b.block===true)block(a.sub,subject);
   return{id:reportId,status:'received',reviewAvailable:false};
  }
  ensureOpen(c,a.sub);
  if(operation==='accept'||operation==='decline'){
   if(operation==='accept'&&!a.verified)throw new DomainError(403,'Complete identity verification before accepting a new connection');
   if(c.recipient!==a.sub)throw new DomainError(403,'Only the recipient may respond to a pending interest');
   const status=operation==='accept'?'accepted':'declined';
   if(c.status==='accepted'&&operation==='accept')return{status,duplicate:true};
   if(c.status!=='pending')throw new DomainError(403,'Only the recipient may respond to a pending interest');
   const now=new Date().toISOString();db.prepare('UPDATE connections SET status=? WHERE id=?').run(status,id);
   db.prepare("UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE account=? AND event_key=?").run(now,a.sub,'interest.'+id);
   audit(a.sub,`connection.${status}`,subject);db.prepare('INSERT INTO notifications(account,event_key,kind,reference,title,body,created_at) VALUES(?,?,?,?,?,?,?)').run(subject,`connection.${status}.${id}`,'connection',id,status==='accepted'?'Your interest was accepted':'Your connection request has an update',status==='accepted'?'Open your connection when you’re ready to say hello.':'Open Connections to view its current status.',now);return{status};
  }
  if(operation==='close'){db.prepare("UPDATE connections SET status='closed' WHERE id=?").run(id);db.prepare("UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE kind='message' AND reference=?").run(new Date().toISOString(),id);audit(a.sub,'connection.closed',subject);return{status:'closed'};}
  if(operation==='messages'){
   canSend({id:a.sub},c);return conversations.send(c,a.sub,b);
  }
  throw new DomainError(405,'Method not allowed');
 });
}
serve(Number(process.env.PORT||4102),async(req,url)=>{
 const result=await handle(req,url);
 const match=url.pathname.match(/^\/connections\/([^/]+)\/(accept|decline|close|block|report|messages|read|progression)$/);
 if(req.method==='POST'&&match&&!result?.duplicate&&(match[2]!=='read'||result?.changed)){phone.afterMutation(match[1]);live.afterMutation(match[1],actor(req).sub,match[2]);}
 if(req.method==='POST'&&url.pathname==='/connections'&&result?.id)live.notifyThread(result.id);
 return result;
});

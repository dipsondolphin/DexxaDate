import {randomUUID,createHash} from 'node:crypto';
import {actor,checkAccountSession,json,sign} from './runtime.mjs';
import {availableAccounts} from './account-availability.mjs';
import {DomainError} from './domain.mjs';
import {callConfig,callCapabilities,callNoticeVersion,callSessionHash,validateDescription,turnConfiguration,activeCallStates} from './call-domain.mjs';
const digest=s=>createHash('sha256').update(s).digest('hex'),uuid=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
export function calls(db,{contact,ensureOpen,transaction,notify,config=callConfig(),clock=Date.now,validate=checkAccountSession}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS call_sessions(id TEXT PRIMARY KEY,connection_id TEXT NOT NULL,caller TEXT NOT NULL,callee TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 0,client_id TEXT NOT NULL,request_hash TEXT NOT NULL,caller_session TEXT NOT NULL,callee_session TEXT NOT NULL DEFAULT '',caller_expires INTEGER NOT NULL,callee_expires INTEGER NOT NULL DEFAULT 0,caller_direct INTEGER NOT NULL,callee_direct INTEGER NOT NULL DEFAULT 0,consent_version TEXT NOT NULL,caller_consent_at INTEGER NOT NULL,callee_consent_at INTEGER,created_at INTEGER NOT NULL,accepted_at INTEGER,connected_at INTEGER,ended_at INTEGER,reason TEXT NOT NULL DEFAULT '',ring_end INTEGER NOT NULL,hard_end INTEGER NOT NULL,caller_seen INTEGER NOT NULL,callee_seen INTEGER NOT NULL DEFAULT 0,UNIQUE(caller,client_id));
 CREATE INDEX IF NOT EXISTS call_sessions_owner ON call_sessions(caller,created_at);
 CREATE INDEX IF NOT EXISTS call_sessions_callee ON call_sessions(callee,created_at);
 CREATE INDEX IF NOT EXISTS call_sessions_active ON call_sessions(status,hard_end);
 CREATE TABLE IF NOT EXISTS call_locks(account TEXT PRIMARY KEY,call_id TEXT NOT NULL);`);
 db.exec("UPDATE call_sessions SET status='ended',reason='service_restarted',ended_at=COALESCE(ended_at,cast(unixepoch('subsec')*1000 AS INTEGER)),caller_session='',callee_session='',version=version+1 WHERE status IN ('ringing','connecting','active');DELETE FROM call_locks;");
 const rooms=new Map();let disposed=false,sweeping=false;
 const active=c=>activeCallStates.includes(c.status),row=id=>db.prepare('SELECT * FROM call_sessions WHERE id=?').get(id);
 function owned(id,a){const c=row(id);if(!c||![c.caller,c.callee].includes(a.sub))throw new DomainError(404,'Call not found');return c;}
 const side=(c,a)=>c.caller===a.sub?'caller':'callee';
 function bound(c,a){const s=side(c,a);if(c[s+'_session']!==callSessionHash(a.sid))throw new DomainError(409,'This call is open on another signed-in device');return s;}
 function view(c,a){const s=side(c,a);return{id:c.id,connectionId:c.connection_id,kind:c.kind,status:c.status,version:c.version,role:s,onThisDevice:c[s+'_session']===callSessionHash(a.sid),directRequested:Boolean(c.caller_direct),transport:c.callee_consent_at?(c.caller_direct&&c.callee_direct?'direct':'relay'):null,createdAt:c.created_at,acceptedAt:c.accepted_at,connectedAt:c.connected_at,endedAt:c.ended_at,reason:c.reason,ringEnd:c.ring_end,hardEnd:c.hard_end};}
 function finish(c,status,reason){if(!c||!active(c))return;db.prepare("UPDATE call_sessions SET status=?,reason=?,ended_at=?,caller_session='',callee_session='',version=version+1 WHERE id=? AND status IN ('ringing','connecting','active')").run(status,reason,clock(),c.id);db.prepare('DELETE FROM call_locks WHERE call_id=?').run(c.id);rooms.delete(c.id);notify(c.connection_id);}
 function current(c){
  if(!active(c))throw new DomainError(409,'This call has ended');
  const now=clock();
  if(c.ring_end<=now&&c.status==='ringing'){finish(c,'missed','not_answered');throw new DomainError(409,'This invitation expired');}
  const reason=c.hard_end<=now?'time_limit':c.status!=='ringing'&&(c.caller_seen<=now-20000||c.callee_seen<=now-20000)?'connection_lost':
   c.status==='connecting'&&c.accepted_at<=now-45000?'setup_timeout':'';
  if(reason){finish(c,'ended',reason);throw new DomainError(409,'This call has ended');}
  return c;
 }
 function connection(c,account){const p=contact(c.connection_id,account);ensureOpen(p,account);if(p.status!=='accepted'||!p.started||p.paused)throw new DomainError(403,'A started, mutually accepted, unpaused conversation is required');return p;}
 async function authority(sessions){try{const r=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/call-status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'relationship-service',scope:'call-session-status'})},body:JSON.stringify({sessions}),signal:AbortSignal.timeout(1500)});if(!r.ok)throw Error();const rows=await r.json();return sessions.every(s=>rows.some(r=>r.account===s.account&&r.hash===s.hash&&r.available===true));}catch{throw new DomainError(503,'Call authority is temporarily unavailable');}}
 async function eligible(req,c,a,{answering=false}={}){
  current(c);connection(c,a.sub);const fresh=await validate(req);if(!fresh.verified||fresh.sub!==a.sub)throw new DomainError(403,'Current identity verification is required for calls');
  const sessions=[{account:c.caller,hash:c.caller_session},...(answering?[{account:a.sub,hash:callSessionHash(a.sid)}]:c.callee_session?[{account:c.callee,hash:c.callee_session}]:[])];
  if(!await authority(sessions)){finish(row(c.id),'ended','session_unavailable');throw new DomainError(403,'A participant is no longer available for this call');}if(disposed)throw new DomainError(503,'Calling is unavailable');c=current(owned(c.id,a));connection(c,a.sub);return c;
 }
 async function sweep(){if(disposed||sweeping)return;sweeping=true;try{
  let all=db.prepare("SELECT * FROM call_sessions WHERE status IN ('ringing','connecting','active') LIMIT 16").all();
  for(const c of all)try{current(c);connection(c,c.caller);}catch{finish(row(c.id),'ended','connection_unavailable');}
  all=db.prepare("SELECT * FROM call_sessions WHERE status IN ('ringing','connecting','active') LIMIT 16").all();if(!all.length)return;
  let ok=false,reason='session_unavailable';try{ok=await authority(all.flatMap(c=>[{account:c.caller,hash:c.caller_session},...(c.callee_session?[{account:c.callee,hash:c.callee_session}]:[])]));}catch{reason='authority_unavailable';}
  if(disposed)return;if(!ok&&reason==='authority_unavailable'){for(const c of all)finish(row(c.id),'ended',reason);return;}if(!ok){for(const c of all){let allowed=false;try{allowed=await authority([{account:c.caller,hash:c.caller_session},...(c.callee_session?[{account:c.callee,hash:c.callee_session}]:[])]);}catch{}if(disposed)return;if(!allowed)finish(row(c.id),'ended',reason);}}
 }finally{sweeping=false;}}
 const timer=setInterval(()=>{void sweep().catch(()=>{});},5000);timer.unref();
 function consent(b){if(b.consent!==true||b.noticeVersion!==callNoticeVersion||typeof b.direct!=='boolean'||b.direct&&!config.directAvailable||!b.direct&&!config.relayReady)throw new DomainError(400,'Choose an available connection mode and confirm call consent');}
 return{dispose(){disposed=true;clearInterval(timer);rooms.clear();},sweep,
  stopAccount(account){for(const c of db.prepare("SELECT * FROM call_sessions WHERE (caller=? OR callee=?) AND status IN ('ringing','connecting','active')").all(account,account))finish(c,'ended','account_unavailable');},
  afterMutation(id){const c=db.prepare("SELECT * FROM call_sessions WHERE connection_id=? AND status IN ('ringing','connecting','active')").get(id);if(c)try{connection(c,c.caller);}catch{finish(c,'ended','connection_unavailable');}},
  async route(req,url,a){
   if(a.scope)throw new DomainError(403,'Account call session required');
   if(url.pathname==='/calls'&&req.method==='GET'){const live=db.prepare("SELECT * FROM call_sessions WHERE (caller=? OR callee=?) AND status IN ('ringing','connecting','active') ORDER BY created_at DESC LIMIT 1").get(a.sub,a.sub);if(live)try{current(live);connection(live,a.sub);}catch{finish(row(live.id),'ended','connection_unavailable');}return{...callCapabilities(config),current:live&&active(row(live.id))?view(row(live.id),a):null,recent:db.prepare('SELECT * FROM call_sessions WHERE caller=? OR callee=? ORDER BY created_at DESC LIMIT 10').all(a.sub,a.sub).map(c=>view(c,a))};}
   const invite=url.pathname.match(/^\/connections\/([^/]+)\/calls$/);
   if(invite&&req.method==='POST'){
    const b=await json(req);if(!config.enabled)throw new DomainError(503,'Calls are not activated');if(!uuid(b.clientId)||!['voice','video'].includes(b.kind))throw new DomainError(400,'Choose a voice or video call and a request identifier');consent(b);
    let p=contact(invite[1],a.sub);ensureOpen(p,a.sub);if(p.initiator!==a.sub||!p.started||p.status!=='accepted'||p.paused||!a.verified)throw new DomainError(403,'The verified initiating woman invites after the conversation begins');
    const fresh=await validate(req);if(!fresh.verified||!(await availableAccounts([p.initiator,p.recipient],{verifiedOnly:true})).has(p.recipient))throw new DomainError(403,'Both members must be currently verified and available');
    const hash=digest(JSON.stringify([p.id,b.kind,b.direct,callNoticeVersion]));
    const result=transaction(()=>{p=contact(p.id,a.sub);ensureOpen(p,a.sub);if(p.paused||p.status!=='accepted'||!p.started)throw new DomainError(403,'This conversation is unavailable');
     const old=db.prepare('SELECT * FROM call_sessions WHERE caller=? AND client_id=?').get(a.sub,b.clientId);if(old){if(old.request_hash!==hash)throw new DomainError(409,'Request identifier belongs to another call');if(active(old))bound(old,a);return{...view(old,a),duplicate:true};}
     if(db.prepare('SELECT 1 FROM call_locks WHERE account IN (?,?)').get(p.initiator,p.recipient))throw new DomainError(409,'One of you already has a call in progress');if(db.prepare('SELECT count(*) n FROM call_locks').get().n>=32)throw new DomainError(429,'Calling is busy. Please try again shortly');
     if(db.prepare('SELECT count(*) n FROM call_sessions WHERE caller=? AND created_at>?').get(a.sub,clock()-3600000).n>=6)throw new DomainError(429,'Call invitation limit reached. Try again later');if(db.prepare('SELECT 1 FROM call_sessions WHERE connection_id=? AND created_at>?').get(p.id,clock()-30000))throw new DomainError(429,'Give this connection a moment before another invitation');
     const id=randomUUID(),now=clock(),ringEnd=Math.min(now+60000,a.exp*1000);if(ringEnd<now+5000)throw new DomainError(401,'Sign in again before starting a call');
     db.prepare("INSERT INTO call_sessions(id,connection_id,caller,callee,kind,status,client_id,request_hash,caller_session,caller_expires,caller_direct,consent_version,caller_consent_at,created_at,ring_end,hard_end,caller_seen) VALUES(?,?,?,?,?,'ringing',?,?,?,?,?,?,?,?,?,?,?)").run(id,p.id,p.initiator,p.recipient,b.kind,b.clientId,hash,callSessionHash(a.sid),a.exp*1000,Number(b.direct),callNoticeVersion,now,now,ringEnd,Math.min(now+1800000,a.exp*1000),now);db.prepare('INSERT INTO call_locks VALUES(?,?),(?,?)').run(p.initiator,id,p.recipient,id);rooms.set(id,{offer:null,answer:null,connected:new Set()});return view(row(id),a);
    });notify(p.id);return result;
   }
   const m=url.pathname.match(/^\/calls\/([a-f0-9-]{36})(?:\/(accept|decline|end|ice|signals|heartbeat))?$/);if(!m)throw new DomainError(404,'Not found');let c=owned(m[1],a);const action=m[2];
   if(!action&&req.method==='GET'){if(active(c))try{current(c);connection(c,a.sub);}catch{finish(row(c.id),'ended','connection_unavailable');}return view(row(c.id),a);}
   if(['end','decline'].includes(action)&&req.method==='POST'){await json(req);c=owned(c.id,a);if(action==='decline'&&(c.callee!==a.sub||!['ringing','declined'].includes(c.status)))throw new DomainError(409,'This invitation cannot be declined');finish(c,action==='decline'?'declined':'ended',action==='decline'?'declined':c.status==='ringing'?'cancelled':'hangup');return view(row(c.id),a);}
   if(!config.enabled){finish(c,'ended','calling_disabled');throw new DomainError(503,'Calls are not activated');}
   if(action==='accept'&&req.method==='POST'){
    const b=await json(req);consent(b);c=owned(c.id,a);if(c.callee!==a.sub)throw new DomainError(403,'Only the invited member may answer');if(c.status!=='ringing'){current(c);bound(c,a);if(Boolean(c.callee_direct)!==b.direct)throw new DomainError(409,'This call cannot change connection mode');return view(await eligible(req,c,a),a);}c=await eligible(req,c,a,{answering:true});
    const result=transaction(()=>{c=current(owned(c.id,a));if(c.status!=='ringing'||c.version!==b.version)throw new DomainError(409,'This invitation changed. Refresh before answering');if(c.caller_direct&&!b.direct&&!config.relayReady)throw new DomainError(400,'A private relay is unavailable in this test environment');const now=clock();db.prepare("UPDATE call_sessions SET status='connecting',callee_session=?,callee_expires=?,callee_direct=?,callee_consent_at=?,accepted_at=?,callee_seen=?,caller_seen=?,hard_end=min(hard_end,?),version=version+1 WHERE id=?").run(callSessionHash(a.sid),a.exp*1000,Number(b.direct),now,now,now,now,a.exp*1000,c.id);return view(row(c.id),a);});notify(c.connection_id);return result;
   }
   // A client may hold its request body open while a participant blocks or revokes
   // a session. Consume the body before rechecking live call authority.
   const body=req.method==='POST'&&['signals','heartbeat'].includes(action)?await json(req):null;
   c=await eligible(req,c,a);const role=bound(c,a);if(c.status==='ringing')throw new DomainError(409,'Wait for both members to accept');
   if(action==='ice'&&req.method==='GET')return turnConfiguration(config,c,role,clock());
   if(action==='heartbeat'&&req.method==='POST'){
    const b=body;if(typeof b.connected!=='boolean'||Object.keys(b).some(k=>k!=='connected'))throw new DomainError(400,'Only the connection status is accepted');c=current(owned(c.id,a));bound(c,a);db.prepare('UPDATE call_sessions SET '+role+'_seen=? WHERE id=?').run(clock(),c.id);const room=rooms.get(c.id);if(!room){finish(c,'ended','service_restarted');throw new DomainError(409,'Start a new call');}if(b.connected)room.connected.add(role);else room.connected.delete(role);if(room.connected.size===2&&c.status==='connecting'){db.prepare("UPDATE call_sessions SET status='active',connected_at=?,version=version+1 WHERE id=?").run(clock(),c.id);notify(c.connection_id);}return view(row(c.id),a);
   }
   if(action==='signals'){
    const room=rooms.get(c.id);if(!room){finish(c,'ended','service_restarted');throw new DomainError(409,'Start a new call');}
    if(req.method==='GET')return{description:role==='caller'?room.answer?.description||null:room.offer?.description||null};
    if(req.method==='POST'){const b=body,type=role==='caller'?'offer':'answer';if(!uuid(b.clientId)||b.type!==type||Object.keys(b).some(k=>!['clientId','type','sdp'].includes(k)))throw new DomainError(400,'Invalid call signal');if(type==='answer'&&!room.offer)throw new DomainError(409,'Wait for the invitation offer');const sdp=validateDescription(c.kind,type,b.sdp,!(c.caller_direct&&c.callee_direct)),hash=digest(sdp),old=room[type];if(old){if(old.hash!==hash||old.clientId!==b.clientId)throw new DomainError(409,'This call cannot renegotiate. Start a new invitation');return{status:'accepted',duplicate:true};}room[type]={clientId:b.clientId,hash,description:{type,sdp}};notify(c.connection_id);return{status:'accepted'};}
   }
   throw new DomainError(405,'Method not allowed');
  }
 };
}

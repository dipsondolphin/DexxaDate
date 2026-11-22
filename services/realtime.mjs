import {Readable} from 'node:stream';
import {checkAccountSession,json,streamResult} from './runtime.mjs';
import {availableAccounts} from './account-availability.mjs';
import {DomainError} from './domain.mjs';

export function realtime(db,{contact,ensureOpen,transaction,clock=Date.now,validate=checkAccountSession}){
 db.exec(`CREATE TABLE IF NOT EXISTS live_preferences(account TEXT PRIMARY KEY,presence_enabled INTEGER NOT NULL DEFAULT 0,typing_enabled INTEGER NOT NULL DEFAULT 0,read_receipts_enabled INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 0);`);
 const clients=new Set(),typing=new Map();
 const settings=account=>{const p=db.prepare('SELECT * FROM live_preferences WHERE account=?').get(account);return{presence:Boolean(p?.presence_enabled),typing:Boolean(p?.typing_enabled),readReceipts:Boolean(p?.read_receipts_enabled),version:p?.version||0};};
 function notify(account,closedThread){for(const client of clients)if(client.account===account)client.signal(closedThread);}
 function contacts(account){notify(account);for(const c of db.prepare("SELECT initiator,recipient FROM connections WHERE (initiator=? OR recipient=?) AND status='accepted' LIMIT 100").all(account,account))notify(c.initiator===account?c.recipient:c.initiator);}
 function clearTyping(account,connection){for(const [key,value] of typing)if(value.account===account&&(!connection||value.connection===connection)){typing.delete(key);notifyThread(value.connection);}}
 function notifyThread(id){const c=db.prepare('SELECT * FROM connections WHERE id=?').get(id);if(!c)return;if(c.status!=='accepted'||c.paused)for(const [key,t] of typing)if(t.connection===id)typing.delete(key);const closed=['closed','declined'].includes(c.status)?c.id:undefined;notify(c.initiator,closed);notify(c.recipient,closed);}
 function online(account){return [...clients].some(c=>c.account===account&&c.verified&&c.checkedAt>clock()-15000&&!c.closed);}
 function stopAccount(account){clearTyping(account);for(const c of [...clients])if(c.account===account)c.stop();contacts(account);}
 function stream(req,a){
  if(clients.size>=128||[...clients].filter(c=>c.account===a.sub).length>=3)throw new DomainError(429,'Live connection limit reached. Close another inbox or refresh shortly.');
  let accepting=true,pending=false,ended=false,checking=false,timer,deadline;
  const closedThreads=new Set();
  const body=new Readable({highWaterMark:1024,read(){accepting=true;flush();}});
  const client={account:a.sub,verified:Boolean(a.verified),checkedAt:clock(),closed:false,signal(id){if(id&&closedThreads.size<8)closedThreads.add(id);pending=true;flush();},stop(){if(ended)return;ended=true;cleanup();body.push(null);}};
  function flush(){
   while(!ended&&accepting&&closedThreads.size){const id=closedThreads.values().next().value;closedThreads.delete(id);accepting=body.push('event: closed-thread\ndata: '+JSON.stringify({id})+'\n\n');}
   if(!ended&&accepting&&pending){pending=false;accepting=body.push('event: sync\ndata: {}\n\n');}
  }
  function cleanup(){if(client.closed)return;ended=true;client.closed=true;clearInterval(timer);clearTimeout(deadline);clients.delete(client);if(!online(a.sub))clearTyping(a.sub);contacts(a.sub);}
  body.on('close',cleanup);body.on('error',cleanup);clients.add(client);
  body.push('event: ready\ndata: {}\n\n');contacts(a.sub);
  timer=setInterval(async()=>{if(ended||checking)return;checking=true;try{const current=await validate(req);if(ended||client.closed)return;if(current.scope||current.sub!==a.sub)throw Error();const changed=client.verified!==Boolean(current.verified);client.verified=Boolean(current.verified);client.checkedAt=clock();if(changed){clearTyping(a.sub);contacts(a.sub);}if(!ended&&accepting)accepting=body.push(': heartbeat\n\n');}catch{client.stop();}finally{checking=false;}},10000);timer.unref();
  deadline=setTimeout(()=>client.stop(),Math.max(1,Math.min(55000,a.exp*1000-clock())));deadline.unref();
  return streamResult(body,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, private','X-Accel-Buffering':'no','Content-Security-Policy':"default-src 'none'"});
 }
 async function eligible(id,a){let c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent required');const peer=c.initiator===a.sub?c.recipient:c.initiator;if(!a.verified)throw new DomainError(403,'Current identity verification is required for live signals');const available=await availableAccounts([a.sub,peer],{verifiedOnly:true});c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted'||c.paused||!available.has(a.sub)||!available.has(peer))throw new DomainError(403,'Live signals are unavailable for this connection');return{c,peer};}
 return{notifyThread,notifyAccount:contacts,notifyOwner:notify,stopAccount,settings,dispose(){for(const client of [...clients])client.stop();typing.clear();},
  afterMutation(id,account,operation){if(operation==='messages')clearTyping(account,id);notifyThread(id);},
  async route(req,url,a){
   if(a.scope)throw new DomainError(403,'Account session required for live messaging');
   if(url.pathname==='/events'&&req.method==='GET'){if(url.search)throw new DomainError(400,'Live events do not accept URL parameters');return stream(req,a);}
   if(url.pathname==='/live-settings'&&req.method==='GET')return settings(a.sub);
   if(url.pathname==='/live-settings'&&req.method==='PUT'){
    const b=await json(req);if(Object.keys(b).some(k=>!['presence','typing','readReceipts','version'].includes(k))||!Number.isSafeInteger(b.version)||b.version<0||!['presence','typing','readReceipts'].every(k=>typeof b[k]==='boolean'))throw new DomainError(400,'Choose each live privacy option and its current version');
    const result=transaction(()=>{if(settings(a.sub).version!==b.version)throw new DomainError(409,'Live privacy settings changed. Refresh before saving');db.prepare('INSERT INTO live_preferences VALUES(?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET presence_enabled=excluded.presence_enabled,typing_enabled=excluded.typing_enabled,read_receipts_enabled=excluded.read_receipts_enabled,version=excluded.version').run(a.sub,Number(b.presence),Number(b.typing),Number(b.readReceipts),b.version+1);return settings(a.sub);});if(!b.typing)clearTyping(a.sub);contacts(a.sub);return result;
   }
   const m=url.pathname.match(/^\/connections\/([^/]+)\/(live|typing)$/);if(!m)throw new DomainError(404,'Not found');
   if(m[2]==='typing'&&req.method==='POST'){
    const b=await json(req);if(typeof b.active!=='boolean'||Object.keys(b).some(k=>k!=='active'))throw new DomainError(400,'Only a typing activity flag is accepted');const {c,peer}=await eligible(m[1],a);if(!c.started&&c.initiator!==a.sub)throw new DomainError(403,'The initiating woman begins the conversation');
    const self=settings(a.sub),other=settings(peer);if(b.active&&(!self.typing||!other.typing))return{status:'private'};
    const key=JSON.stringify([a.sub,c.id]),now=clock();for(const [k,t] of typing)if(t.until+8000<=now)typing.delete(k);const old=typing.get(key);
    if(!b.active){if(old?.until>now){old.until=0;notifyThread(c.id);}return{status:'stopped'};}
    if(old&&old.sentAt>now-4000)return{status:'throttled'};if(!old&&typing.size>=2048)throw new DomainError(429,'Live activity is busy. Try again shortly');typing.set(key,{account:a.sub,connection:c.id,until:now+8000,sentAt:now});notifyThread(c.id);return{status:'typing'};
   }
   if(m[2]==='live'&&req.method==='GET'){
    const {c,peer}=await eligible(m[1],a),self=settings(a.sub),other=settings(peer),until=typing.get(JSON.stringify([peer,c.id]))?.until||0;
    const visibleTyping=self.typing&&other.typing&&online(peer)&&until>clock();return{online:self.presence&&other.presence&&online(peer),typing:visibleTyping,typingExpiresIn:visibleTyping?Math.max(0,Math.min(8000,until-clock())):0,readReceipts:self.readReceipts&&other.readReceipts,peerReadThrough:self.readReceipts&&other.readReceipts?(db.prepare('SELECT last_seq FROM conversation_reads WHERE account=? AND connection_id=?').get(peer,c.id)?.last_seq||0):null};
   }
   throw new DomainError(405,'Method not allowed');
  }
 };
}

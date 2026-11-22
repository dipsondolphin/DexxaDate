import {chatPhotoMessage} from './chat-photo-store.mjs';
import {voiceMessage} from './voice-store.mjs';
import {randomUUID} from 'node:crypto';
import {checkAccountSession,json,sign} from './runtime.mjs';
import {DomainError,validateText} from './domain.mjs';
import {availableAccounts} from './account-availability.mjs';
export function messaging(db,{contact,ensureOpen,blocked,transaction}){
 const columns=db.prepare('PRAGMA table_info(messages)').all().map(c=>c.name);
 if(!columns.includes('sequence'))db.exec('ALTER TABLE messages ADD COLUMN sequence INTEGER');
 if(!columns.includes('client_id'))db.exec('ALTER TABLE messages ADD COLUMN client_id TEXT');
 if(!columns.includes('kind'))db.exec("ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
 if(!columns.includes('photo_id'))db.exec('ALTER TABLE messages ADD COLUMN photo_id TEXT');
 if(!columns.includes('voice_id'))db.exec('ALTER TABLE messages ADD COLUMN voice_id TEXT');
 db.exec(`UPDATE messages SET sequence=rowid WHERE sequence IS NULL;
 CREATE UNIQUE INDEX IF NOT EXISTS messages_sequence ON messages(sequence);
 CREATE INDEX IF NOT EXISTS messages_page ON messages(connection_id,sequence);
 CREATE UNIQUE INDEX IF NOT EXISTS messages_retry ON messages(connection_id,sender,client_id);
 CREATE TABLE IF NOT EXISTS message_counter(name TEXT PRIMARY KEY,value INTEGER NOT NULL);
 INSERT INTO message_counter SELECT 'global',COALESCE(MAX(sequence),0) FROM messages WHERE true ON CONFLICT(name) DO UPDATE SET value=MAX(value,excluded.value);
 CREATE TABLE IF NOT EXISTS conversation_reads(account TEXT NOT NULL,connection_id TEXT NOT NULL,last_seq INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account,connection_id));
 CREATE TABLE IF NOT EXISTS conversation_organization(
   account TEXT NOT NULL, connection_id TEXT NOT NULL,
   favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
   archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
   version INTEGER NOT NULL CHECK(version>=1),
   PRIMARY KEY(account,connection_id)
 );
 CREATE INDEX IF NOT EXISTS connections_recipient ON connections(recipient);
 CREATE TRIGGER IF NOT EXISTS conversation_reopen_on_message AFTER INSERT ON messages
 BEGIN
   UPDATE conversation_organization SET archived=0,version=version+1
   WHERE connection_id=NEW.connection_id AND archived=1 AND account=(
     SELECT CASE WHEN initiator=NEW.sender THEN recipient WHEN recipient=NEW.sender THEN initiator END
     FROM connections WHERE id=NEW.connection_id AND status='accepted'
   );
 END;`);
 const getOrganization=db.prepare('SELECT favorite,archived,version FROM conversation_organization WHERE account=? AND connection_id=?');
 const setOrganization=db.prepare(`INSERT INTO conversation_organization VALUES(?,?,?,?,?)
   ON CONFLICT(account,connection_id) DO UPDATE SET favorite=excluded.favorite,archived=excluded.archived,version=excluded.version`);
 const activityPage=db.prepare(`WITH activity AS (
   SELECT c.*,c.rowid AS position,COALESCE((SELECT MAX(sequence) FROM messages WHERE connection_id=c.id),0) AS activity
   FROM connections c
   LEFT JOIN conversation_organization o ON o.account=$account AND o.connection_id=c.id
   WHERE (c.initiator=$account OR c.recipient=$account) AND
     CASE $filter
       WHEN 'inbox' THEN COALESCE(o.archived,0)=0
       WHEN 'archived' THEN o.archived=1
       WHEN 'favorites' THEN o.favorite=1
       WHEN 'unread' THEN c.status='accepted' AND EXISTS (
         SELECT 1 FROM messages m WHERE m.connection_id=c.id AND m.sender<>$account AND m.sequence>COALESCE(
           (SELECT last_seq FROM conversation_reads WHERE account=$account AND connection_id=c.id),0)
       )
       ELSE 1
     END
 )
 SELECT * FROM activity WHERE (activity,position)<($sequence,$position) ORDER BY activity DESC,position DESC LIMIT 101`);
 function organization(account,id){
  const state=getOrganization.get(account,id);
  return {favorite:Boolean(state?.favorite),archived:Boolean(state?.archived),version:state?.version??0};
 }
 async function organize(req,account,id){
  const body=await json(req);
  if(Object.keys(body).length!==3||typeof body.favorite!=='boolean'||typeof body.archived!=='boolean'||
     !Number.isSafeInteger(body.version)||body.version<0){
   throw new DomainError(400,'Choose favorite and archive settings and include their current version');
  }
  await checkAccountSession(req);
  return transaction(()=>{
   const c=contact(id,account);
   ensureOpen(c,account);
   if(c.status!=='accepted')throw new DomainError(403,'Mutual consent required');
   const previous=organization(account,id);
   if(previous.version!==body.version)throw new DomainError(409,'Conversation settings changed. Refresh and try again.');
   if(previous.favorite===body.favorite&&previous.archived===body.archived)return previous;
   setOrganization.run(account,id,Number(body.favorite),Number(body.archived),previous.version+1);
   return organization(account,id);
  });
 }
 function open(c,account){return c.status==='accepted'&&!blocked(account,c.initiator===account?c.recipient:c.initiator);}
 function view(c,account,verified=true){return{id:c.id,initiator:c.initiator,recipient:c.recipient,status:c.status,started:c.started,paused:Boolean(c.paused),stage:c.stage,canSend:Boolean(verified)&&open(c,account)&&!c.paused&&Boolean(c.started||c.initiator===account)};}
 function cursor(value){if(!/^[1-9]\d{0,15}$/.test(value)||!Number.isSafeInteger(Number(value)))throw new DomainError(400,'Invalid message cursor');return Number(value);}
 return{
  send(c,account,b){
   const body=validateText(b.text);if(b.clientId!==undefined&&(typeof b.clientId!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(b.clientId)))throw new DomainError(400,'Invalid message retry identifier');
   if(b.clientId){const prior=db.prepare('SELECT id,sequence,body,kind FROM messages WHERE connection_id=? AND sender=? AND client_id=?').get(c.id,account,b.clientId);if(prior){if(prior.kind!=='text'||prior.body!==body)throw new DomainError(409,'This retry identifier already belongs to a different message');return{id:prior.id,sequence:prior.sequence,duplicate:true};}}
   const sequence=db.prepare("UPDATE message_counter SET value=value+1 WHERE name='global' RETURNING value").get().value,id=randomUUID();
   db.prepare('INSERT INTO messages(id,connection_id,sender,body,created_at,sequence,client_id) VALUES(?,?,?,?,?,?,?)').run(id,c.id,account,body,new Date().toISOString(),sequence,b.clientId||null);db.prepare('UPDATE connections SET started=1 WHERE id=?').run(c.id);
   const recipient=c.initiator===account?c.recipient:c.initiator;
   db.prepare('INSERT OR IGNORE INTO notifications(account,event_key,kind,reference,title,body,created_at) VALUES(?,?,?,?,?,?,?)').run(recipient,'message.'+id,'message',c.id,'A new message is waiting','Open Messages to continue your conversation.',new Date().toISOString());
   return{id,sequence,duplicate:false};
  },
  async route(req,url,a,notifyOwner){
   if(url.pathname==='/conversations'&&req.method==='GET'){
    const ordered=url.searchParams.get('order')==='activity',before=url.searchParams.get('before');
    const filter=url.searchParams.get('filter')??'all';
    let connections, nextCursor=null;
    if(ordered){
     if(!['all','inbox','archived','favorites','unread'].includes(filter))throw new DomainError(400,'Unknown conversation filter');
     const pair=before?.match(/^(0|[1-9]\d{0,15})\.([1-9]\d{0,15})$/)?.slice(1).map(Number);
     if(before!==null&&(!pair||!pair.every(Number.isSafeInteger)))throw new DomainError(400,'Invalid conversation cursor');
     const [sequence,position]=pair??[Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER];
     const page=activityPage.all({$account:a.sub,$filter:filter,$sequence:sequence,$position:position});
     connections=page.slice(0,100);
     if(page.length>100){const last=connections.at(-1);nextCursor=last.activity+'.'+last.position;}
    }else{
     connections=db.prepare('SELECT * FROM connections WHERE initiator=? OR recipient=? ORDER BY rowid DESC LIMIT 100').all(a.sub,a.sub);
    }
    const active=await availableAccounts(connections.map(c=>c.initiator===a.sub?c.recipient:c.initiator),{verifiedOnly:true});
    const items=connections.map(c=>{const available=open(c,a.sub)&&active.has(c.initiator===a.sub?c.recipient:c.initiator),last=available?db.prepare('SELECT body,created_at,sequence,sender FROM messages WHERE connection_id=? ORDER BY sequence DESC LIMIT 1').get(c.id):null,read=db.prepare('SELECT last_seq FROM conversation_reads WHERE account=? AND connection_id=?').get(a.sub,c.id)?.last_seq||0,unread=available?db.prepare('SELECT count(*) AS n FROM messages WHERE connection_id=? AND sender<>? AND sequence>?').get(c.id,a.sub,read).n:0;return{...view(c,a.sub,a.verified),canSend:available&&view(c,a.sub,a.verified).canSend,memberId:c.initiator===a.sub?c.recipient:c.initiator,available,lastMessage:last||null,unread,organization:organization(a.sub,c.id)};});
    let labels=[];const ids=[...new Set(items.filter(c=>c.available||c.status==='pending').map(c=>c.memberId))];
    if(ids.length)try{const r=await fetch((process.env.PROFILE_URL||'http://127.0.0.1:4103')+'/internal/member-labels',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'relationship-service',scope:'relationships-display'})},body:JSON.stringify({ids}),signal:AbortSignal.timeout(800)});if(r.ok)labels=await r.json();}catch{}
    const named=items.filter(c=>!ordered||filter!=='unread'||c.unread>0).map(c=>({...c,memberName:labels.find(p=>p.id===c.memberId)?.name||(c.memberId.startsWith('erased-')?'Deleted member':'Member '+c.memberId.slice(0,8))}));
    return{account:a.sub,...(ordered?{nextCursor}:{}),items:ordered?named:named.sort((x,y)=>(y.lastMessage?.sequence||0)-(x.lastMessage?.sequence||0))};
   }
   const match=url.pathname.match(/^\/connections\/([^/]+)\/(history|read|organization)$/);if(!match)throw new DomainError(404,'Not found');const id=match[1];let c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent required');
   if(match[2]==='organization'&&req.method==='PUT'){
    if(a.scope)throw new DomainError(403,'An account session is required to organize conversations');
    const result=await organize(req,a.sub,id);
    notifyOwner(a.sub);
    return result;
   }
   if(match[2]==='history'&&req.method==='GET'){
    const peer=c.initiator===a.sub?c.recipient:c.initiator,available=(await availableAccounts([peer],{verifiedOnly:true})).has(peer);c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent required');
    for(const key of url.searchParams.keys())if(!['before','after'].includes(key))throw new DomainError(400,'Unknown message filter');
    const before=url.searchParams.get('before'),after=url.searchParams.get('after');if(before!==null&&after!==null)throw new DomainError(400,'Choose one message cursor');const forward=after!==null,value=forward?cursor(after):before!==null?cursor(before):Number.MAX_SAFE_INTEGER;
    let rows=db.prepare(`SELECT id,sender,body,created_at,sequence,kind,voice_id,photo_id,CASE WHEN sender=? AND kind='text' THEN client_id END AS client_id FROM messages WHERE connection_id=? AND sequence${forward?'>':'<'}? ORDER BY sequence ${forward?'ASC':'DESC'} LIMIT 51`).all(a.sub,id,value);const more=rows.length>50;rows=rows.slice(0,50);if(!forward)rows.reverse();
    return{account:a.sub,connection:{...view(c,a.sub,a.verified&&available),available,organization:organization(a.sub,c.id)},messages:rows.map(({client_id,...r})=>({...r,...(client_id?{clientId:client_id}:{}),photo:r.kind==='photo'?chatPhotoMessage(db.prepare('SELECT id,width,height,status FROM chat_photos WHERE id=?').get(r.photo_id)):null,voiceNote:r.kind==='voice'?voiceMessage(db.prepare('SELECT id,duration,status FROM voice_notes WHERE id=?').get(r.voice_id)):null})),nextBefore:!forward&&more?String(rows[0].sequence):null,hasMoreAfter:forward&&more};
   }
   if(match[2]==='read'&&req.method==='POST'){const b=await json(req);return transaction(()=>{c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent required');if(!Number.isSafeInteger(b.through)||b.through<1||!db.prepare('SELECT 1 FROM messages WHERE connection_id=? AND sequence=?').get(id,b.through))throw new DomainError(400,'A displayed message sequence from this conversation is required');const prior=db.prepare('SELECT last_seq FROM conversation_reads WHERE account=? AND connection_id=?').get(a.sub,id)?.last_seq||0;db.prepare('INSERT INTO conversation_reads VALUES(?,?,?) ON CONFLICT(account,connection_id) DO UPDATE SET last_seq=MAX(last_seq,excluded.last_seq)').run(a.sub,id,b.through);db.prepare("UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE account=? AND kind='message' AND reference=? AND event_key IN (SELECT 'message.'||id FROM messages WHERE connection_id=? AND sequence<=?)").run(new Date().toISOString(),a.sub,id,id,b.through);return{status:'acknowledged',changed:b.through>prior};});}
   throw new DomainError(405,'Method not allowed');
  }
 };
}

import stages from '../shared/relationship-stages.json' with {type:'json'};
import {DomainError} from './domain.mjs';
import {json} from './runtime.mjs';
export function progression(db,{contact,ensureOpen,transaction}){
 const columns=db.prepare('PRAGMA table_info(connections)').all().map(c=>c.name);
 for(const [name,type] of [['stage',"TEXT NOT NULL DEFAULT 'getting-to-know'"],['proposed_stage','TEXT'],['progress_version','INTEGER NOT NULL DEFAULT 0'],['paused','INTEGER NOT NULL DEFAULT 0']])if(!columns.includes(name))db.exec(`ALTER TABLE connections ADD COLUMN ${name} ${type}`);
 db.exec(`CREATE TABLE IF NOT EXISTS connection_events(id INTEGER PRIMARY KEY AUTOINCREMENT,connection_id TEXT NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,stage TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS connection_event_page ON connection_events(connection_id,id);`);
 function snapshot(c,account){return{id:c.id,stage:c.stage,proposedStage:c.proposed_stage,paused:Boolean(c.paused),version:c.progress_version,started:Boolean(c.started),womanInitiated:c.initiator===account,canPropose:c.initiator===account&&Boolean(c.started)&&!c.paused&&!c.proposed_stage&&c.stage!==stages.at(-1).id,canRespond:c.recipient===account&&Boolean(c.proposed_stage)&&!c.paused,stages};}
 return async(req,url,a)=>{
  const match=url.pathname.match(/^\/connections\/([^/]+)\/progression$/);if(!match)throw new DomainError(404,'Not found');const id=match[1];let c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent is required');
  if(req.method==='GET')return{...snapshot(c,a.sub),events:db.prepare('SELECT id,actor,event,stage,created_at FROM connection_events WHERE connection_id=? ORDER BY id DESC LIMIT 50').all(id)};
  if(req.method!=='POST')throw new DomainError(405,'Method not allowed');const body=await json(req);
  return transaction(()=>{
   c=contact(id,a.sub);ensureOpen(c,a.sub);if(c.status!=='accepted')throw new DomainError(403,'Mutual consent is required');
   if(!Number.isSafeInteger(body.version)||body.version<0)throw new DomainError(400,'The current journey version is required');
   if(body.version!==c.progress_version)throw new DomainError(409,'This journey changed. Refresh before trying again.');
   const controls=['pause','resume','propose','cancel'];if(controls.includes(body.action)&&c.initiator!==a.sub)throw new DomainError(403,'The initiating woman controls conversation pace and proposals');
   let stage=c.stage,proposal=c.proposed_stage,paused=c.paused;
   switch(body.action){
    case 'pause': if(paused)throw new DomainError(409,'This conversation is already paused');paused=1;proposal=null;break;
    case 'resume': if(!paused)throw new DomainError(409,'This conversation is not paused');paused=0;break;
    case 'propose': {
     if(!c.started||paused||proposal)throw new DomainError(409,'Begin the conversation and resolve any paused or pending step first');
     const next=stages[stages.findIndex(s=>s.id===stage)+1];if(!next||body.stage!==next.id)throw new DomainError(400,'Choose the next available milestone');proposal=next.id;break;
    }
    case 'cancel': if(!proposal)throw new DomainError(409,'There is no pending proposal');proposal=null;break;
    case 'accept': case 'decline':
     if(c.recipient!==a.sub)throw new DomainError(403,'Only the recipient may respond to this proposal');
     if(!proposal||paused||!c.started)throw new DomainError(409,'There is no available milestone proposal');
     if(body.action==='accept')stage=proposal;proposal=null;break;
    default:throw new DomainError(400,'Choose a valid journey action');
   }
   const version=c.progress_version+1,now=new Date().toISOString();
   db.prepare('UPDATE connections SET stage=?,proposed_stage=?,paused=?,progress_version=? WHERE id=?').run(stage,proposal,paused,version,id);
   db.prepare('INSERT INTO connection_events(connection_id,actor,event,stage,created_at) VALUES(?,?,?,?,?)').run(id,a.sub,body.action,body.action==='propose'?proposal:stage,now);
   const recipient=c.initiator===a.sub?c.recipient:c.initiator;
   db.prepare('INSERT INTO notifications(account,event_key,kind,reference,title,body,created_at) VALUES(?,?,?,?,?,?,?)').run(recipient,`journey.${id}.${version}`,'journey',id,'Your connection journey changed','Open your connection to review its latest pace or milestone.',now);
   return snapshot(contact(id,a.sub),a.sub);
  });
 };
}

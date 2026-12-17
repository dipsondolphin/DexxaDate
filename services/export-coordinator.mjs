import {platformPrivacyOrigins} from './platform-privacy.mjs';
import {randomBytes,randomUUID,hkdfSync} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {Readable} from 'node:stream';
import {DomainError} from './domain.mjs';
import {activeSession,authAudit} from './auth-store.mjs';
import {json,sign,streamResult} from './runtime.mjs';
import {initExportSnapshots,captureSnapshot,snapshotPage,dropSnapshot,expireSnapshots,exportServices,exportTTL,seal,open,verifyExportPage,validSnapshotSummary} from './export-snapshot.mjs';

export function exportCoordinator(db,{tx,matches,password,mfa}){
 initExportSnapshots(db);
 db.exec(`CREATE TABLE IF NOT EXISTS privacy_export_jobs(id TEXT PRIMARY KEY,account TEXT NOT NULL,auth_version INTEGER NOT NULL,status TEXT NOT NULL,cursor INTEGER NOT NULL DEFAULT 0,page INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,key_envelope BLOB,manifest TEXT NOT NULL DEFAULT '[]',bytes INTEGER NOT NULL DEFAULT 0,records INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,expires_at INTEGER NOT NULL,completed_at TEXT);
 CREATE INDEX IF NOT EXISTS export_owner ON privacy_export_jobs(account,created_at);
 CREATE TABLE IF NOT EXISTS privacy_export_chunks(job TEXT NOT NULL,account TEXT NOT NULL,service TEXT NOT NULL,page INTEGER NOT NULL,payload BLOB NOT NULL,hash TEXT NOT NULL,bytes INTEGER NOT NULL,records INTEGER NOT NULL,PRIMARY KEY(job,service,page));
 CREATE TABLE IF NOT EXISTS privacy_export_worker_health(id INTEGER PRIMARY KEY CHECK(id=1),last_seen_at TEXT NOT NULL);`);
 const configured=process.env.PRIVACY_EXPORT_KEY;
 const master=configured||(/^[a-fA-F0-9]{64}$/.test(process.env.AUTH_EMAIL_KEY||'')?Buffer.from(hkdfSync('sha256',Buffer.from(process.env.AUTH_EMAIL_KEY,'hex'),Buffer.from('solace-export'),Buffer.from('envelope-v1'),32)).toString('hex'):null);
 if(master&&!/^[a-fA-F0-9]{64}$/.test(master))throw Error('PRIVACY_EXPORT_KEY must contain 64 hex characters');
 const origins={profiles:process.env.PROFILE_URL||'http://127.0.0.1:4103',relationships:process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102',referrals:process.env.REFERRAL_URL||'http://127.0.0.1:4104',membership:process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105',hospitality:process.env.HOSPITALITY_URL||'http://127.0.0.1:4107',...platformPrivacyOrigins(db)};
 if(origins.platform&&!exportServices.includes('platform'))exportServices.push('platform');
 const keyFor=j=>open(j.key_envelope,master,'export-key|'+j.id).toString('hex');
 function discard(j,status){dropSnapshot(db,j.id);db.prepare('DELETE FROM privacy_export_chunks WHERE job=?').run(j.id);db.prepare('UPDATE privacy_export_jobs SET status=?,key_envelope=NULL,lease=NULL,lease_until=0 WHERE id=?').run(status,j.id);}
 function sweep(){expireSnapshots(db);for(const j of db.prepare("SELECT j.*,a.auth_version AS current_version,a.deletion_requested_at FROM privacy_export_jobs j LEFT JOIN accounts a ON a.id=j.account WHERE j.key_envelope IS NOT NULL").all())if(j.expires_at<=Date.now()||j.current_version==null||j.current_version!==j.auth_version||j.deletion_requested_at)discard(j,j.expires_at<=Date.now()?'expired':'cancelled');
  db.prepare("DELETE FROM privacy_export_jobs WHERE key_envelope IS NULL AND expires_at<?").run(Date.now()-7*exportTTL);
 }
 sweep();const timer=setInterval(()=>{try{tx(sweep);}catch{}},60000);timer.unref();
 function view(j){return{id:j.id,status:j.status,canRetry:j.status==='failed'&&Boolean(j.key_envelope),completedStores:Math.min(j.cursor,exportServices.length),totalStores:exportServices.length,records:j.records,bytes:j.bytes,createdAt:j.created_at,expiresAt:new Date(j.expires_at).toISOString(),completedAt:j.completed_at,error:j.last_error,format:'Gzip-compressed JSON Lines'};}
 async function prove(req,claims){const b=await json(req);password(b.password);const user=db.prepare('SELECT * FROM accounts WHERE id=?').get(claims.sub);if(!await matches(b.password,user))throw new DomainError(403,'Current password is incorrect');
  const result=tx(()=>{activeSession(db,claims,{allowPrivacy:true});if(db.prepare('SELECT password FROM accounts WHERE id=?').get(claims.sub)?.password!==user.password)throw new DomainError(409,'Credentials changed. Sign in again.');return mfa.consumeForRecovery(claims.sub,b.code,'privacy_export');});if(result.denied)throw new DomainError(result.denied,result.message);return user;
 }
 async function runOne(){
  const job=tx(()=>{sweep();db.prepare('INSERT INTO privacy_export_worker_health VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at').run(new Date().toISOString());
   const j=db.prepare("SELECT * FROM privacy_export_jobs WHERE (status='queued' OR (status='running' AND lease_until<?)) AND next_attempt<=? ORDER BY created_at LIMIT 1").get(Date.now(),Date.now());if(!j)return null;
   const lease=randomBytes(24).toString('hex');db.prepare("UPDATE privacy_export_jobs SET status='running',lease=?,lease_until=? WHERE id=?").run(lease,Date.now()+120000,j.id);return{...j,lease};});
  if(!job)return{processed:false};const service=exportServices[job.cursor];
  try{
   const key=keyFor(job);let data;
   if(service==='auth')data=tx(()=>({summary:captureSnapshot(db,'auth',job.account,job.id,key,job.expires_at),page:snapshotPage(db,job.id,job.page)}));
   else{const r=await fetch(origins[service]+'/internal/privacy-export/snapshot',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'export-coordinator',scope:'export-snapshot',account:job.account,job:job.id,lease:job.lease})},body:JSON.stringify({key,page:job.page}),signal:AbortSignal.timeout(15000)});if(!r.ok){const e=await r.json();throw new DomainError(r.status,e.error);}data=await r.json();}
   const s=data.summary;
   if(!validSnapshotSummary(s,job.account,job.id,service,job.expires_at))throw Error('Invalid snapshot manifest');
   if(s.pages>job.page){if(data.page?.index!==job.page)throw Error('Invalid export page');verifyExportPage(data.page,key,job.id,service);}else if(data.page!==null||s.pages!==job.page)throw Error('Missing export page');
   tx(()=>{
    sweep();const current=db.prepare("SELECT * FROM privacy_export_jobs WHERE id=? AND lease=? AND status='running'").get(job.id,job.lease);if(!current)return;
    const manifest=JSON.parse(current.manifest),prior=manifest[job.cursor];if(prior&&JSON.stringify(prior)!==JSON.stringify(s))throw Error('Snapshot changed during export');manifest[job.cursor]=s;
    if(data.page){const p=data.page,payload=Buffer.from(p.payload,'base64'),stored=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM privacy_export_chunks').get().n;
     if(stored+payload.length>256*1024*1024||current.bytes+p.bytes>128*1024*1024)throw new DomainError(507,'Export storage limit reached. Contact support for a managed export.');
     db.prepare('INSERT INTO privacy_export_chunks VALUES(?,?,?,?,?,?,?,?)').run(job.id,job.account,service,p.index,payload,p.hash,p.bytes,p.records);
    }
    const done=!data.page||job.page+1===s.pages,cursor=job.cursor+(done?1:0),finished=cursor===exportServices.length;
    if(done){const totals=db.prepare('SELECT count(*) AS pages,coalesce(sum(bytes),0) AS bytes,coalesce(sum(records),0) AS records FROM privacy_export_chunks WHERE job=? AND service=?').get(job.id,service);if(totals.pages!==s.pages||totals.bytes!==s.bytes||totals.records!==s.records)throw Error('Incomplete snapshot');}
    db.prepare('UPDATE privacy_export_jobs SET status=?,cursor=?,page=?,attempts=0,next_attempt=0,lease=NULL,lease_until=0,manifest=?,bytes=bytes+?,records=records+?,last_error=\'\',completed_at=? WHERE id=?').run(finished?'ready':'queued',cursor,done?0:job.page+1,JSON.stringify(manifest),data.page?.bytes||0,data.page?.records||0,finished?new Date().toISOString():null,job.id);
    if(finished){dropSnapshot(db,job.id);authAudit(db,job.account,'privacy.export_ready',job.id);}
   });return{processed:true,service};
  }catch(e){tx(()=>{const j=db.prepare("SELECT * FROM privacy_export_jobs WHERE id=? AND lease=? AND status='running'").get(job.id,job.lease);if(!j)return;const attempts=j.attempts+1,permanent=[413,507].includes(e.status);db.prepare('UPDATE privacy_export_jobs SET status=?,attempts=?,next_attempt=?,lease=NULL,lease_until=0,last_error=? WHERE id=?').run(permanent||attempts>=5?'failed':'queued',attempts,Date.now()+Math.min(60000,1000*2**attempts),permanent?e.message:'A store could not be collected or verified. Retry when all account services are available.',job.id);});return{processed:true,service,status:'retry_or_failed'};}
 }
 return{
  async internal(req,url,a){if(req.method!=='POST')throw new DomainError(405,'Method not allowed');await json(req);
   if(url.pathname==='/internal/exports/run'&&a.scope==='export-worker'&&a.sub==='export-worker')return runOne();
   throw new DomainError(403,'Scoped export worker required');
  },
  async permit(req,a){const b=await json(req);if(a.scope!=='export-participant'||a.sub!==b.service+'-service'||!exportServices.slice(1).includes(b.service))throw new DomainError(403,'Export participant required');
   const j=db.prepare("SELECT j.* FROM privacy_export_jobs j JOIN accounts a ON a.id=j.account WHERE j.id=? AND j.account=? AND j.lease=? AND j.status='running' AND j.lease_until>? AND j.expires_at>? AND j.auth_version=a.auth_version AND a.deletion_requested_at IS NULL").get(b.job,b.account,b.lease,Date.now(),Date.now());
   if(!j||exportServices[j.cursor]!==b.service)throw new DomainError(403,'Export permit expired');return{expiresAt:j.expires_at};
  },
  async route(req,url,claims){
   if(!master)throw new DomainError(503,'Private export storage is not configured');tx(sweep);
   const p=url.pathname;
   if(p==='/privacy/exports'&&req.method==='GET')return{items:db.prepare('SELECT * FROM privacy_export_jobs WHERE account=? ORDER BY created_at DESC LIMIT 10').all(claims.sub).map(view),ttlHours:24,workerSeenAt:db.prepare('SELECT last_seen_at FROM privacy_export_worker_health WHERE id=1').get()?.last_seen_at||null};
   if(p==='/privacy/exports'&&req.method==='POST'){
    const user=await prove(req,claims);return tx(()=>{activeSession(db,claims,{allowPrivacy:true});sweep();if(db.prepare("SELECT 1 FROM privacy_export_jobs WHERE account=? AND status IN ('queued','running','ready','failed')").get(claims.sub))throw new DomainError(409,'Cancel or remove your current export before requesting another');
     if(db.prepare("SELECT count(*) AS n FROM auth_audit WHERE account=? AND event='privacy.async_export_requested' AND created_at>?").get(claims.sub,new Date(Date.now()-3600000).toISOString()).n>=5)throw new DomainError(429,'Up to five background export requests are available per hour');
     if(db.prepare("SELECT count(*) AS n FROM privacy_export_jobs WHERE key_envelope IS NOT NULL").get().n>=1000)throw new DomainError(503,'Export queue is full. Try again later.');
     const id=randomUUID(),key=randomBytes(32),now=new Date().toISOString();db.prepare("INSERT INTO privacy_export_jobs(id,account,auth_version,status,key_envelope,created_at,expires_at) VALUES(?,?,?,'queued',?,?,?)").run(id,claims.sub,user.auth_version,seal(key,master,'export-key|'+id),now,Date.now()+exportTTL);authAudit(db,claims.sub,'privacy.async_export_requested',id);return view(db.prepare('SELECT * FROM privacy_export_jobs WHERE id=?').get(id));});
   }
   const match=p.match(/^\/privacy\/exports\/([a-f0-9-]{36})\/(cancel|retry|download)$/);if(!match||req.method!=='POST')throw new DomainError(404,'Export not found');
   let j=db.prepare('SELECT * FROM privacy_export_jobs WHERE id=? AND account=?').get(match[1],claims.sub);if(!j)throw new DomainError(404,'Export not found');
   if(match[2]==='cancel'){await json(req);return tx(()=>{activeSession(db,claims,{allowPrivacy:true});discard(j,'cancelled');return{status:'cancelled'};});}
   await prove(req,claims);activeSession(db,claims,{allowPrivacy:true});tx(sweep);j=db.prepare('SELECT * FROM privacy_export_jobs WHERE id=? AND account=?').get(match[1],claims.sub);
   if(!j)throw new DomainError(404,'Export not found');
   if(match[2]==='retry'){if(j.status!=='failed'||!j.key_envelope)throw new DomainError(409,'Only an unexpired failed export can be retried');db.prepare("UPDATE privacy_export_jobs SET status='queued',attempts=0,next_attempt=0,last_error='' WHERE id=?").run(j.id);return{status:'queued'};}
   if(j.status!=='ready'||!j.key_envelope)throw new DomainError(409,'This export is not ready or has expired');
   let manifest,key;const pages=[];
   try{manifest=JSON.parse(j.manifest);key=keyFor(j);if(!Array.isArray(manifest)||manifest.length!==exportServices.length)throw Error();for(const [i,s]of manifest.entries()){if(!validSnapshotSummary(s,j.account,j.id,exportServices[i],j.expires_at))throw Error();let bytes=0,records=0;const datasets=Object.fromEntries(Object.keys(s.datasets).map(k=>[k,0]));
    for(let page=0;page<s.pages;page++){const row=db.prepare('SELECT * FROM privacy_export_chunks WHERE job=? AND service=? AND page=?').get(j.id,s.service,page);if(!row)throw Error();const verified=verifyExportPage({...row,index:page,payload:Buffer.from(row.payload).toString('base64')},key,j.id,s.service);bytes+=row.bytes;records+=row.records;for(const r of verified.lines)datasets[r.dataset]++;pages.push({service:s.service,page,hash:row.hash});}
    if(bytes!==s.bytes||records!==s.records||JSON.stringify(datasets)!==JSON.stringify(s.datasets))throw Error();}
   }catch{discard(j,'failed');db.prepare("UPDATE privacy_export_jobs SET last_error='Stored export failed integrity checks. Remove it and request a new file.' WHERE id=?").run(j.id);throw new DomainError(409,'Stored export failed integrity checks. No download was produced.');}
   authAudit(db,claims.sub,'privacy.export_downloaded',j.id);
   const header={type:'manifest',format:'solace-personal-data-v2',account:j.account,complete:true,generatedAt:j.completed_at,scope:'Account-owned records and authored contributions; credentials, staff notes and other members’ private submissions excluded.',consistency:'Immutable snapshot within each store; stores are captured at different times.',stores:manifest,pages};
   async function* chunks(){yield gzipSync(Buffer.from(JSON.stringify(header)+'\n'));for(const p of pages){activeSession(db,claims,{allowPrivacy:true});const current=db.prepare('SELECT status,key_envelope FROM privacy_export_jobs WHERE id=?').get(j.id);if(current?.status!=='ready'||!current.key_envelope||Date.now()>=j.expires_at)throw Error('Download no longer authorized');const row=db.prepare('SELECT * FROM privacy_export_chunks WHERE job=? AND service=? AND page=?').get(j.id,p.service,p.page);yield verifyExportPage({...row,index:p.page,payload:Buffer.from(row.payload).toString('base64')},key,j.id,p.service).packed;}}
   return streamResult(Readable.from(chunks()),{'Content-Type':'application/gzip','Content-Disposition':`attachment; filename="solace-personal-data-${j.id}.jsonl.gz"`});
  },
 };
}

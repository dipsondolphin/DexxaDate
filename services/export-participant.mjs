import {initExportSnapshots,captureSnapshot,snapshotPage,expireSnapshots} from './export-snapshot.mjs';
import {json,sign} from './runtime.mjs';
import {DomainError} from './domain.mjs';
export function exportParticipant(db,service){
 initExportSnapshots(db);expireSnapshots(db);const timer=setInterval(()=>expireSnapshots(db),60000);timer.unref();
 return async(req,url,a)=>{
  if(req.method!=='POST'||url.pathname!=='/internal/privacy-export/snapshot'||a.sub!=='export-coordinator'||a.scope!=='export-snapshot'||typeof a.account!=='string'||typeof a.job!=='string'||typeof a.lease!=='string')throw new DomainError(403,'Active export permit required');
  const b=await json(req);if(!/^[a-f0-9]{64}$/.test(b.key)||!Number.isSafeInteger(b.page)||b.page<0)throw new DomainError(400,'Invalid snapshot request');
  let permit;try{const r=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/exports/permit',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:service+'-service',scope:'export-participant'})},body:JSON.stringify({job:a.job,lease:a.lease,account:a.account,service}),signal:AbortSignal.timeout(1500)});if(!r.ok)throw Error();permit=await r.json();}catch{throw new DomainError(503,'Export authority unavailable');}
  db.exec('BEGIN IMMEDIATE');try{const summary=captureSnapshot(db,service,a.account,a.job,b.key,permit.expiresAt),page=snapshotPage(db,a.job,b.page);db.exec('COMMIT');return{summary,page};}catch(e){db.exec('ROLLBACK');throw e;}
 };
}

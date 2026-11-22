import {randomUUID,createHash} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {binary,json,checkAccountSession,actor} from './runtime.mjs';
import {mediaKey,mediaHash,mediaLimits,mediaView,encryptMediaChunk,decryptMediaChunk} from './media-store.mjs';
import {expireOriginals,originalCapacity,originalRetentionMs} from './media-originals.mjs';
import {normalizeVideo,cleanupVideoWork,removeVideoJobWork} from './video-normalize.mjs';
import {videoToolsReady} from './video-tools.mjs';
import policy from './media-policy.json' with {type:'json'};

const sourceContext='solace-video-source-v1',ttl=86400000;
export function profileVideo(db,{identities,media}){
 const active=new Map();let uploading=false;
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 function dropSources(id){db.prepare('DELETE FROM profile_video_sources WHERE asset_id=?').run(id);}
 function cancel(id){db.prepare("UPDATE profile_video_jobs SET status='cancelled',phase='',lease=NULL,lease_until=0,can_retry=0 WHERE id=? AND status NOT IN ('completed','removed')").run(id);dropSources(id);active.get(id)?.controller.abort();}
 function sweep(){expireOriginals(db);for(const j of db.prepare("SELECT id FROM profile_video_jobs WHERE expires_at<=? AND status IN ('queued','processing','failed')").all(Date.now())){cancel(j.id);db.prepare("UPDATE profile_video_jobs SET status='expired' WHERE id=?").run(j.id);}db.prepare("DELETE FROM profile_video_jobs WHERE expires_at<? AND status NOT IN ('queued','processing')").run(Date.now()-7*ttl);}
 sweep();const timer=setInterval(()=>{try{tx(sweep);void cleanupVideoWork().catch(()=>{});}catch{}},60000);timer.unref();
 const view=j=>({id:j.id,status:j.status,phase:j.phase,attempts:j.attempts,canRetry:Boolean(j.can_retry),error:j.error,createdAt:j.created_at,expiresAt:new Date(j.expires_at).toISOString(),assetId:j.asset_id});
 async function snapshot(a){sweep();const item=db.prepare("SELECT * FROM profile_media WHERE account=? AND kind='video' LIMIT 1").get(a.sub),original=item&&db.prepare('SELECT delete_after FROM media_originals WHERE asset_id=?').get(item.id);return{item:item?{...mediaView(item),originalDeleteAt:original?new Date(original.delete_after).toISOString():null}:null,jobs:db.prepare('SELECT * FROM profile_video_jobs WHERE account=? ORDER BY created_at DESC LIMIT 5').all(a.sub).map(view),canPublish:Boolean(a.verified),processingAvailable:Boolean(process.env.MEDIA_ENCRYPTION_KEY)&&await videoToolsReady(),workerSeenAt:db.prepare('SELECT last_seen_at FROM profile_video_worker_health WHERE id=1').get()?.last_seen_at||null,policy:policy.video,originalRetentionDays:90};}
 async function runOne(){
  if(active.size)return{processed:false};
  const job=tx(()=>{sweep();db.prepare('INSERT INTO profile_video_worker_health VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_seen_at=excluded.last_seen_at').run(new Date().toISOString());if(db.prepare("SELECT 1 FROM profile_video_jobs WHERE status='processing' AND lease_until>? LIMIT 1").get(Date.now()))return null;
   const j=db.prepare("SELECT * FROM profile_video_jobs WHERE (status='queued' OR (status='processing' AND lease_until<=?)) AND next_attempt<=? ORDER BY created_at LIMIT 1").get(Date.now(),Date.now());if(!j)return null;const lease=randomUUID();db.prepare("UPDATE profile_video_jobs SET status='processing',phase='probing',lease=?,lease_until=? WHERE id=?").run(lease,Date.now()+300000,j.id);return{...j,lease};});
  if(!job)return{processed:false};const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),150000);deadline.unref();
  const finished=(async()=>{
   try{
    if(!(await identities([job.account])).length){tx(()=>cancel(job.id));return{processed:true,status:'cancelled'};}
    if(!await videoToolsReady())throw new DomainError(503,'Video compression tools are unavailable. Retry when processing is restored.');
    const result=await normalizeVideo(async handle=>{
     const hash=createHash('sha256');let part=0,bytes=0;
     for(const row of db.prepare('SELECT * FROM profile_video_sources WHERE asset_id=? ORDER BY part').iterate(job.id)){
      if(controller.signal.aborted)throw new DomainError(409,'Video processing cancelled');if(row.account!==job.account||row.part!==part++)throw new DomainError(400,'Original video integrity check failed');
      let raw;try{raw=decryptMediaChunk(row,sourceContext);}catch{throw new DomainError(400,'Original video integrity check failed');}hash.update(raw);bytes+=raw.length;let offset=0;while(offset<raw.length){const written=await handle.write(raw,offset,raw.length-offset);if(!written.bytesWritten)throw new DomainError(503,'Video scratch storage could not be written');offset+=written.bytesWritten;}
     }
     if(bytes!==job.input_bytes||hash.digest('hex')!==job.source_hash)throw new DomainError(400,'Original video integrity check failed');
    },{signal:controller.signal,jobId:job.id,onPhase:phase=>db.prepare("UPDATE profile_video_jobs SET phase=? WHERE id=? AND lease=? AND status='processing'").run(phase,job.id,job.lease)});
    if(!(await identities([job.account])).length){tx(()=>cancel(job.id));return{processed:true,status:'cancelled'};}
    return tx(()=>{
     const current=db.prepare("SELECT * FROM profile_video_jobs WHERE id=? AND lease=? AND status='processing' AND lease_until>? AND expires_at>?").get(job.id,job.lease,Date.now(),Date.now());if(!current||controller.signal.aborted)return{processed:true,status:'cancelled'};
     if(db.prepare("SELECT 1 FROM profile_media WHERE account=? AND kind='video'").get(job.account))throw new DomainError(409,'Remove your current introduction before adding another');
     const used=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM profile_media_chunks').get().n;if(used+result.data.length+2048>mediaLimits.storage)throw new DomainError(507,'Media storage is full. Retry after storage is available.');
     originalCapacity(db,job.input_bytes);const now=Date.now(),stamp=new Date(now).toISOString();
     db.prepare("INSERT INTO profile_media(id,account,position,width,height,bytes,hash,created_at,kind,duration,frame_rate) VALUES(?,?,0,?,?,?,?,?,'video',?,?)").run(job.id,job.account,result.probe.width,result.probe.height,result.data.length,result.hash,stamp,result.probe.durationSeconds,result.probe.frameRate);
     for(let offset=0,part=0;offset<result.data.length;offset+=mediaLimits.chunk,part++)db.prepare('INSERT INTO profile_media_chunks VALUES(?,?,?,?)').run(job.id,job.account,part,encryptMediaChunk(result.data.subarray(offset,offset+mediaLimits.chunk),job.id,job.account,part));
     db.prepare('INSERT INTO media_originals VALUES(?,?,?,?,?,?,?,?,?)').run(job.id,job.account,'video',job.input_bytes,job.source_hash,sourceContext,stamp,null,now+originalRetentionMs);
     db.prepare('INSERT INTO media_original_chunks SELECT asset_id,account,part,payload FROM profile_video_sources WHERE asset_id=?').run(job.id);dropSources(job.id);
     db.prepare("UPDATE profile_video_jobs SET status='completed',phase='',lease=NULL,lease_until=0,can_retry=0,error='',asset_id=?,completed_at=? WHERE id=?").run(job.id,stamp,job.id);media.bump(job.account);return{processed:true,status:'completed'};
    });
   }catch(e){return tx(()=>{const j=db.prepare("SELECT * FROM profile_video_jobs WHERE id=? AND lease=? AND status='processing'").get(job.id,job.lease);if(!j)return{processed:true,status:'cancelled'};const storageFailure=['ENOSPC','EDQUOT','EACCES','EPERM','EBUSY','EEXIST','ENOTDIR'].includes(e.code),recoverable=[503,507].includes(e.status)||storageFailure,attempts=j.attempts+1,status=recoverable&&attempts<3?'queued':'failed';
     db.prepare('UPDATE profile_video_jobs SET status=?,phase=\'\',attempts=?,next_attempt=?,lease=NULL,lease_until=0,can_retry=?,error=? WHERE id=?').run(status,attempts,Date.now()+Math.min(60000,2000*2**attempts),Number(recoverable),storageFailure?'Private video work storage is unavailable. Retry when storage is restored.':e.status?e.message:'Video processing failed safely. Choose a valid shorter clip.',job.id);if(!recoverable)dropSources(job.id);return{processed:true,status};});
   }finally{clearTimeout(deadline);active.delete(job.id);}
  })();active.set(job.id,{controller,finished,account:job.account});return finished;
 }
 return{
  async internal(req,url,a){if(a.scope!=='video-worker'||a.sub!=='video-worker'||req.method!=='POST'||url.pathname!=='/internal/videos/run')throw new DomainError(403,'Scoped video worker required');await json(req);return runOne();},
  async eraseAccount(account){const jobs=db.prepare('SELECT * FROM profile_video_jobs WHERE account=?').all(account);if(jobs.some(j=>j.status==='processing'&&j.lease_until>Date.now()&&!active.has(j.id)))throw new DomainError(409,'video_cleanup_pending');tx(()=>{for(const j of jobs)if(['queued','processing','failed'].includes(j.status))cancel(j.id);});await Promise.all([...active.values()].filter(v=>v.account===account).map(v=>v.finished));for(const j of jobs)await removeVideoJobWork(j.id);},
  async route(req,url,a){
   if(a.scope)throw new DomainError(403,'Member session required');sweep();const p=url.pathname;
   if(p==='/profiles/me/video'&&req.method==='GET')return snapshot(a);
   if(p==='/profiles/me/video'&&req.method==='POST'){
    mediaKey();if(!await videoToolsReady())throw new DomainError(503,'Video compression is not configured');if(!db.prepare('SELECT 1 FROM profiles WHERE id=?').get(a.sub))throw new DomainError(409,'Save your profile before adding an introduction');
    const mime=req.headers['content-type'],client=req.headers['x-upload-id'];if(!['video/mp4','video/quicktime','video/webm'].includes(mime))throw new DomainError(415,'Choose an MP4, MOV or WebM video');if(typeof client!=='string'||!/^[a-f0-9-]{36}$/.test(client))throw new DomainError(400,'A unique upload identifier is required');
    if(uploading)throw new DomainError(429,'Another video is uploading. Retry shortly.');uploading=true;
    try{
     const raw=await binary(req,policy.video.maxInputBytes,120000),hash=mediaHash(raw);const prior=db.prepare('SELECT * FROM profile_video_jobs WHERE account=? AND client_id=?').get(a.sub,client);if(prior){if(prior.source_hash!==hash)throw new DomainError(409,'This upload identifier belongs to another file');return{job:view(prior),duplicate:true};}
     const signature=raw.toString('ascii',4,8)==='ftyp'?'mp4':raw.subarray(0,4).equals(Buffer.from([26,69,223,163]))?'webm':null;if(!signature||mime==='video/webm'&&signature!=='webm'||mime!=='video/webm'&&signature!=='mp4')throw new DomainError(400,'Video bytes do not match the selected file type');
     await checkAccountSession(req);a=actor(req);
     return tx(()=>{
      if(db.prepare("SELECT 1 FROM profile_media WHERE account=? AND kind='video'").get(a.sub)||db.prepare("SELECT 1 FROM profile_video_jobs WHERE account=? AND status IN ('queued','processing')").get(a.sub))throw new DomainError(409,'Remove or finish your current introduction before uploading another');
      if(db.prepare('SELECT count(*) AS n FROM profile_video_jobs WHERE account=? AND created_at>?').get(a.sub,new Date(Date.now()-3600000).toISOString()).n>=4)throw new DomainError(429,'Up to four video submissions are available per hour');
      const used=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM profile_video_sources').get().n;if(used+raw.length+Math.ceil(raw.length/mediaLimits.chunk)*28>256*1024*1024)throw new DomainError(507,'The compression queue is full. Try again shortly');
      const id=randomUUID(),now=Date.now();db.prepare("INSERT INTO profile_video_jobs(id,account,client_id,source_hash,input_mime,input_bytes,status,created_at,expires_at) VALUES(?,?,?,?,?,?,'queued',?,?)").run(id,a.sub,client,hash,mime,raw.length,new Date(now).toISOString(),now+ttl);
      for(let offset=0,part=0;offset<raw.length;offset+=mediaLimits.chunk,part++)db.prepare('INSERT INTO profile_video_sources VALUES(?,?,?,?)').run(id,a.sub,part,encryptMediaChunk(raw.subarray(offset,offset+mediaLimits.chunk),id,a.sub,part,sourceContext));return{job:view(db.prepare('SELECT * FROM profile_video_jobs WHERE id=?').get(id))};
     });
    }finally{uploading=false;}
   }
   const match=p.match(/^\/profiles\/me\/video\/jobs\/([a-f0-9-]{36})\/(cancel|retry)$/);if(match&&req.method==='POST'){
    await json(req);const j=db.prepare('SELECT * FROM profile_video_jobs WHERE id=? AND account=?').get(match[1],a.sub);if(!j)throw new DomainError(404,'Video job not found');
    if(match[2]==='cancel'){if(!['queued','processing','failed'].includes(j.status))throw new DomainError(409,'Use the introduction controls to remove a completed video');tx(()=>cancel(j.id));await active.get(j.id)?.finished;return{status:'cancelled'};}
    if(j.status!=='failed'||!j.can_retry||j.expires_at<=Date.now())throw new DomainError(409,'This video cannot be retried. Upload a new file');db.prepare("UPDATE profile_video_jobs SET status='queued',attempts=0,next_attempt=0,error='' WHERE id=?").run(j.id);return{status:'queued'};
   }
   throw new DomainError(404,'Video route not found');
  },
 };
}

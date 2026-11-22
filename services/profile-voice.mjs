import {randomUUID} from 'node:crypto';
import {actor,binary,checkAccountSession} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {mediaHash,mediaKey,mediaLimits,mediaView,encryptMediaChunk} from './media-store.mjs';
import {cleanupVoiceWork,normalizeVoice} from './voice-normalize.mjs';
import {voicePolicy} from './voice-store.mjs';
import {videoToolsReady} from './video-tools.mjs';

const noticeVersion='profile-voice-review-v1';
const types=['audio/webm','audio/ogg','audio/mp4','audio/wav','audio/x-wav'];
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const routePath='/profiles/me/voice-introduction';

export function profileVoice(db,{media}){
 let active=null;
 const owned=db.prepare("SELECT * FROM profile_media WHERE account=? AND kind='voice'");
 const saved=db.prepare('SELECT 1 FROM profiles WHERE id=?');
 const lookup=db.prepare('SELECT source_hash,asset_id FROM profile_voice_uploads WHERE account=? AND client_id=?');
 function transaction(work){
  db.exec('BEGIN IMMEDIATE');
  try{const result=work();db.exec('COMMIT');return result;}
  catch(cause){db.exec('ROLLBACK');throw cause;}
 }
 const snapshot=(a,processingAvailable)=>{
  const current=owned.get(a.sub);
  return{item:current?mediaView(current):null,canPublish:Boolean(a.verified),processingAvailable,
   noticeVersion,maxInputBytes:voicePolicy.input,maxSeconds:voicePolicy.seconds};
 };
 function priorResult(a,client,sourceHash){
  const prior=lookup.get(a.sub,client);
  if(!prior)return null;
  if(prior.source_hash!==sourceHash)throw new DomainError(409,'This upload ID belongs to a different recording');
  if(owned.get(a.sub)?.id!==prior.asset_id)throw new DomainError(410,'This recording was removed. Choose a new recording.');
  return{...snapshot(a,true),duplicate:true};
 }
 const tidy=setInterval(()=>{
  void cleanupVoiceWork().catch(()=>{});
  try{db.prepare('DELETE FROM profile_voice_uploads WHERE created_at<?').run(new Date(Date.now()-86400000).toISOString());}catch{}
 },60000);
 tidy.unref();
 return{
  async eraseAccount(account){
   const processing=active;
   if(processing?.account===account){
    processing.controller.abort();
    await processing.done;
   }
   await cleanupVoiceWork({account});
  },
  async route(req,url,a){
   if(a.scope)throw new DomainError(403,'Member session required');
   if(url.pathname!==routePath)throw new DomainError(404,'Voice introduction route not found');
   if(req.method==='GET'){
    return snapshot(a,/^[a-fA-F0-9]{64}$/.test(process.env.MEDIA_ENCRYPTION_KEY||'')&&await videoToolsReady());
   }
   if(req.method!=='POST')throw new DomainError(405,'Method not allowed');
   mediaKey();
   if(!await videoToolsReady())throw new DomainError(503,'Audio compression is unavailable');
   if(!saved.get(a.sub))throw new DomainError(409,'Save your profile before adding a voice introduction');
   const client=req.headers['x-upload-id'],mime=(req.headers['content-type']||'').split(';')[0].toLowerCase();
   if(typeof client!=='string'||!uuid.test(client)||req.headers['x-voice-consent']!==noticeVersion){
    throw new DomainError(400,'A current voice review agreement and upload identifier are required');
   }
   if(!types.includes(mime))throw new DomainError(415,'Choose an M4A, WebM, Ogg or WAV recording');
   const raw=await binary(req,voicePolicy.input);
   const sourceHash=mediaHash(raw),prior=priorResult(a,client,sourceHash);
   if(prior)return prior;
   if(active)throw new DomainError(429,'Another voice introduction is being processed. Try again shortly.');
   if(owned.get(a.sub))throw new DomainError(409,'Remove your current voice introduction before adding another');
   const cutoff=new Date(Date.now()-3600000).toISOString();
   if(db.prepare('SELECT count(*) AS n FROM profile_voice_uploads WHERE account=? AND created_at>?').get(a.sub,cutoff).n>=4){
    throw new DomainError(429,'Up to four voice introductions can be submitted per hour');
   }
   const controller=new AbortController(),account=a.sub;
   let finish;
   const done=new Promise(resolve=>{finish=resolve;});
   active={account,controller,done};
   try{
    const result=await normalizeVoice(raw,{signal:controller.signal,account,strict:true,mime});
    await checkAccountSession(req);a=actor(req);
    return transaction(()=>{
     if(controller.signal.aborted||!saved.get(a.sub))throw new DomainError(409,'The voice introduction could not be saved');
     const prior=priorResult(a,client,sourceHash);
     if(prior)return prior;
     if(owned.get(a.sub))throw new DomainError(409,'A voice introduction is already saved');
     const used=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM profile_media_chunks').get().n;
     if(used+result.data.length+Math.ceil(result.data.length/mediaLimits.chunk)*28>mediaLimits.storage)throw new DomainError(507,'Profile media storage is full');
     const id=randomUUID(),now=new Date().toISOString();
     db.prepare(`INSERT INTO profile_media(id,account,kind,position,width,height,duration,bytes,hash,created_at)
      VALUES(?,?,'voice',0,0,0,?,?,?,?)`).run(id,a.sub,result.duration,result.data.length,result.hash,now);
     const chunk=db.prepare('INSERT INTO profile_media_chunks VALUES(?,?,?,?)');
     for(let offset=0,part=0;offset<result.data.length;offset+=mediaLimits.chunk,part++){
      chunk.run(id,a.sub,part,encryptMediaChunk(result.data.subarray(offset,offset+mediaLimits.chunk),id,a.sub,part));
     }
     db.prepare('INSERT INTO profile_voice_uploads VALUES(?,?,?,?,?,?)').run(a.sub,client,sourceHash,id,noticeVersion,now);
     media.bump(a.sub);
     return snapshot(a,true);
    });
   }finally{active=null;finish();}
  },
 };
}

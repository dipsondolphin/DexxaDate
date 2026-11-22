import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {json,actor,sign,binary,checkAccountSession,streamResult} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {normalizePhoto} from './media-normalize.mjs';
import {expireOriginals,storeOriginal,deleteOriginal,markOriginalShared,reclaimMediaSpace} from './media-originals.mjs';
import {initProfileMedia,mediaLimits,mediaReasons,mediaHash,mediaKey,encryptMediaChunk,decryptMediaChunk,mediaView,publicMedia,publicVideo,publicVoice,sharedPhotoCount} from './media-store.mjs';

export function profileMedia(db,{identities}){
 initProfileMedia(db);let uploading=false;
 const retentionTimer=setInterval(()=>{try{expireOriginals(db);reclaimMediaSpace(db);}catch{}},60000);retentionTimer.unref();
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const list=account=>db.prepare("SELECT * FROM profile_media WHERE account=? AND kind='photo' ORDER BY position,id").all(account);
 function bump(account){db.prepare('INSERT INTO profile_media_settings VALUES(?,1) ON CONFLICT(account) DO UPDATE SET version=version+1').run(account);}
 function snapshot(a){
  expireOriginals(db);
  const galleryShared=sharedPhotoCount(db,a.sub)>=mediaLimits.minSharedPhotos;
  const items=list(a.sub).map(row=>{
   const original=db.prepare('SELECT delete_after FROM media_originals WHERE asset_id=?').get(row.id);
   return{...mediaView(row),published:galleryShared&&Boolean(row.published),originalDeleteAt:original?new Date(original.delete_after).toISOString():null};
  });
  return{items,version:db.prepare('SELECT version FROM profile_media_settings WHERE account=?').get(a.sub)?.version||0,
   canPublish:Boolean(a.verified),configured:Boolean(process.env.MEDIA_ENCRYPTION_KEY),maxPhotos:mediaLimits.photos,
   minSharedPhotos:mediaLimits.minSharedPhotos,galleryShared,maxBytes:mediaLimits.input,reviewMode:'manual',reasons:mediaReasons};
 }
 function resetIncompleteGallery(account){
  if(sharedPhotoCount(db,account)>=mediaLimits.minSharedPhotos)return;
  db.prepare("UPDATE profile_media SET published=0,version=version+1 WHERE account=? AND kind='photo' AND published=1").run(account);
 }
 function canReadShared(row,viewer){
  return row&&(viewer===row.account||(row.status==='approved'&&row.published&&
   (row.kind!=='photo'||sharedPhotoCount(db,row.account)>=mediaLimits.minSharedPhotos)));
 }
 async function staff(req,a){
  if(a.scope||!a.mfaEnabled||a.mfaMethod!=='totp')throw new DomainError(403,'Media review requires an authenticator-confirmed staff session');
  try{const r=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/staff/me',{headers:{Authorization:req.headers.authorization},signal:AbortSignal.timeout(1200)});if(!r.ok)throw new DomainError(r.status===403?403:503,'Media review authority unavailable');const result=await r.json();if(!['global_admin','admin','security'].includes(result.role))throw new DomainError(403,'Media review is restricted to authorized reviewers');return result.role;}catch(e){throw e.status?e:new DomainError(503,'Media review authority unavailable');}
 }
 async function readable(req,a,owner){
  if(a.sub===owner)return;
  const target=db.prepare('SELECT id,gender,discovery_visibility FROM profiles WHERE id=?').get(owner);
  if(!a.verified||!target)throw new DomainError(404,'Media unavailable');
  const identity=(await identities([owner]))[0];if(!identity?.verified)throw new DomainError(404,'Media unavailable');
  let access;try{const r=await fetch((process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102')+'/internal/media-access',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'profile-service',scope:'profile-media-access',viewer:a.sub,owner})},body:'{}',signal:AbortSignal.timeout(1200)});if(!r.ok)throw Error();access=await r.json();}catch{throw new DomainError(503,'Media safety checks are unavailable');}
  const current=db.prepare('SELECT discovery_visibility FROM profiles WHERE id=?').get(owner);
  if(access.blocked||!current||!access.connected&&(current.discovery_visibility!=='discoverable'||identity.gender===a.gender))throw new DomainError(404,'Media unavailable');
 }
 function content(row,req){
  mediaKey();const chunks=db.prepare('SELECT * FROM profile_media_chunks WHERE asset_id=? ORDER BY part').all(row.id);
  let raw;try{if(!chunks.length||chunks.some((r,i)=>r.part!==i||r.account!==row.account))throw Error();raw=Buffer.concat(chunks.map(r=>decryptMediaChunk(r)));if(raw.length!==row.bytes||mediaHash(raw)!==row.hash)throw Error();}catch{throw new DomainError(503,'This media failed a storage integrity check');}
  const video=row.kind==='video',voice=row.kind==='voice';
  const type=video?'video/mp4':voice?'audio/mp4':'image/webp';
  const filename=video?'profile-introduction.mp4':voice?'profile-voice-introduction.m4a':'profile-photo.webp';
  const headers={'Content-Type':type,'Content-Disposition':`inline; filename="${filename}"`,
   'Cache-Control':'no-store, private','Cross-Origin-Resource-Policy':'same-origin',
   'Content-Security-Policy':"default-src 'none'; sandbox",'Content-Length':String(raw.length)};
  let status=200;
  if(video){headers['Accept-Ranges']='bytes';if(req?.headers.range){const m=req.headers.range.match(/^bytes=(\d*)-(\d*)$/);if(!m||!m[1]&&!m[2])throw new DomainError(416,'One valid byte range is required');let start=m[1]?Number(m[1]):Math.max(0,raw.length-Number(m[2])),end=m[1]?(m[2]?Math.min(raw.length-1,Number(m[2])):raw.length-1):raw.length-1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=raw.length||end<start||!m[1]&&Number(m[2])<1)throw new DomainError(416,'Byte range is unavailable');headers['Content-Range']=`bytes ${start}-${end}/${raw.length}`;raw=raw.subarray(start,end+1);headers['Content-Length']=String(raw.length);status=206;}}
  return streamResult(Readable.from([raw]),headers,status);
 }
 const route=async(req,url,a)=>{
  if(a.scope)throw new DomainError(403,'Member session required');const p=url.pathname;
  if(p==='/profiles/me/media'&&req.method==='GET')return snapshot(a);
  if(p==='/profiles/me/media'&&req.method==='POST'){
   mediaKey();if(!db.prepare('SELECT 1 FROM profiles WHERE id=?').get(a.sub))throw new DomainError(409,'Save your profile before adding photos');
   const client=req.headers['x-upload-id'];if(typeof client!=='string'||!/^[a-f0-9-]{36}$/.test(client))throw new DomainError(400,'A unique upload identifier is required');
   if(uploading)throw new DomainError(429,'Another photo is being processed. Please retry shortly.');uploading=true;
   try{
    const raw=await binary(req,mediaLimits.input),sourceHash=mediaHash(raw),prior=db.prepare('SELECT * FROM media_upload_requests WHERE account=? AND client_id=?').get(a.sub,client);
    if(prior){if(prior.source_hash!==sourceHash)throw new DomainError(409,'This upload identifier belongs to a different file');if(!db.prepare('SELECT 1 FROM profile_media WHERE id=? AND account=?').get(prior.asset_id,a.sub))throw new DomainError(410,'This upload was removed. Choose a new photo.');return{...snapshot(a),duplicate:true};}
    if(list(a.sub).length>=mediaLimits.photos)throw new DomainError(409,`You can keep up to ${mediaLimits.photos} photos. Remove one before adding another.`);
    if(db.prepare('SELECT count(*) AS n FROM media_upload_requests WHERE account=? AND created_at>?').get(a.sub,new Date(Date.now()-3600000).toISOString()).n>=12)throw new DomainError(429,'Up to twelve photo uploads are available per hour');
    const normalized=await normalizePhoto(raw,req.headers['content-type']),hash=mediaHash(normalized.data);
    await checkAccountSession(req);a=actor(req);
    return tx(()=>{
     if(list(a.sub).length>=mediaLimits.photos)throw new DomainError(409,'Your photo collection changed. Refresh before uploading.');
     if(db.prepare('SELECT 1 FROM profile_media WHERE account=? AND hash=?').get(a.sub,hash))throw new DomainError(409,'This photo is already in your collection');
     const stored=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM profile_media_chunks').get().n;
     if(stored+normalized.data.length+1024>mediaLimits.storage)throw new DomainError(507,'Photo storage is full. Try again later.');
     const id=randomUUID(),now=new Date().toISOString(),position=(list(a.sub).at(-1)?.position??-1)+1;
     db.prepare('INSERT INTO profile_media(id,account,position,width,height,bytes,hash,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,a.sub,position,normalized.width,normalized.height,normalized.data.length,hash,now);
     for(let offset=0,part=0;offset<normalized.data.length;offset+=mediaLimits.chunk,part++)db.prepare('INSERT INTO profile_media_chunks VALUES(?,?,?,?)').run(id,a.sub,part,encryptMediaChunk(normalized.data.subarray(offset,offset+mediaLimits.chunk),id,a.sub,part));
     storeOriginal(db,{id,account:a.sub,kind:'photo',raw});
     db.prepare('DELETE FROM media_upload_requests WHERE created_at<?').run(new Date(Date.now()-86400000).toISOString());db.prepare('INSERT INTO media_upload_requests VALUES(?,?,?,?,?)').run(a.sub,client,sourceHash,id,now);bump(a.sub);return snapshot(a);
    });
   }finally{uploading=false;}
  }
  if(p==='/profiles/me/media/order'&&req.method==='PUT'){
   const b=await json(req);if(!Number.isSafeInteger(b.version)||!Array.isArray(b.ids)||b.ids.length>mediaLimits.photos||new Set(b.ids).size!==b.ids.length||b.ids.some(id=>typeof id!=='string'))throw new DomainError(400,'Send the complete current photo order');
   return tx(()=>{const current=snapshot(a);if(current.version!==b.version||current.items.length!==b.ids.length||current.items.some(i=>!b.ids.includes(i.id)))throw new DomainError(409,'Your photo collection changed. Refresh before reordering.');b.ids.forEach((id,index)=>db.prepare('UPDATE profile_media SET position=?,version=version+1 WHERE account=? AND id=?').run(index,a.sub,id));bump(a.sub);return snapshot(a);});
  }
  if(p==='/profiles/me/media/sharing'&&req.method==='POST'){
   const {version,ids}=await json(req);
   if(!Number.isSafeInteger(version)||version<0||!Array.isArray(ids)||ids.length<mediaLimits.minSharedPhotos||
    ids.length>mediaLimits.photos||ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length){
    throw new DomainError(400,`Select ${mediaLimits.minSharedPhotos} to ${mediaLimits.photos} approved photos to share`);
   }
   await checkAccountSession(req);a=actor(req);
   if(!a.verified)throw new DomainError(403,'Sharing requires a verified identity');
   return tx(()=>{
    const current=snapshot(a);
    if(current.version!==version)throw new DomainError(409,'Your photo collection changed. Refresh before sharing.');
    const chosen=new Set(ids);
    if(current.items.filter(photo=>chosen.has(photo.id)&&photo.status==='approved').length!==ids.length){
     throw new DomainError(409,'Share only approved photos from your current collection.');
    }
    const setSharing=db.prepare('UPDATE profile_media SET published=?,version=version+1 WHERE id=? AND published<>?');
    const now=Date.now();
    for(const photo of current.items){
     const published=Number(chosen.has(photo.id));
     setSharing.run(published,photo.id,published);
     if(published)markOriginalShared(db,photo.id,now);
    }
    bump(a.sub);return snapshot(a);
   });
  }
  const own=p.match(/^\/profiles\/me\/media\/([a-f0-9-]{36})\/(sharing|remove)$/);
  if(own&&req.method==='POST'){
   const b=await json(req);if(!Number.isSafeInteger(b.version)||b.version<0)throw new DomainError(400,'Current media version required');
   await checkAccountSession(req);a=actor(req);
   return tx(()=>{const row=db.prepare('SELECT * FROM profile_media WHERE id=? AND account=?').get(own[1],a.sub);if(!row)throw new DomainError(404,'Media not found');if(row.version!==b.version)throw new DomainError(409,'This media changed. Refresh before saving.');
    if(own[2]==='remove'){deleteOriginal(db,row.id);db.prepare('DELETE FROM profile_media_chunks WHERE asset_id=?').run(row.id);db.prepare('DELETE FROM media_review_audit WHERE asset_id=?').run(row.id);db.prepare("UPDATE profile_video_jobs SET status='removed',phase='' WHERE account=? AND asset_id=?").run(a.sub,row.id);db.prepare('DELETE FROM profile_media WHERE id=?').run(row.id);}
    else{if(typeof b.published!=='boolean')throw new DomainError(400,'Choose whether to share this media');if(b.published&&(row.status!=='approved'||!a.verified))throw new DomainError(403,'Sharing requires approved media and verified identity');
     if(b.published&&row.kind==='photo'&&sharedPhotoCount(db,a.sub)<mediaLimits.minSharedPhotos){
      throw new DomainError(409,`Select at least ${mediaLimits.minSharedPhotos} approved photos to start sharing your gallery.`);
     }
     db.prepare('UPDATE profile_media SET published=?,version=version+1 WHERE id=?').run(Number(b.published),row.id);if(b.published)markOriginalShared(db,row.id);}
    if(row.kind==='photo')resetIncompleteGallery(a.sub);
    bump(a.sub);return snapshot(a);
   });
  }
  if(p==='/profiles/media/review'&&req.method==='GET'){
   await staff(req,a);const status=url.searchParams.get('status')||'pending_review',kind=url.searchParams.get('kind')||'photo',after=Number(url.searchParams.get('after')||0);if(!['photo','video','voice'].includes(kind)||!['pending_review','approved','rejected'].includes(status)||!Number.isSafeInteger(after)||after<0)throw new DomainError(400,'Invalid media review filter');
   const rows=db.prepare('SELECT rowid AS cursor,* FROM profile_media WHERE status=? AND kind=? AND rowid>? ORDER BY rowid LIMIT 21').all(status,kind,after);return{items:rows.slice(0,20).map(r=>({...mediaView(r),account:r.account,cursor:String(r.cursor)})),nextCursor:rows.length>20?String(rows[19].cursor):null,reasons:mediaReasons};
  }
  const review=p.match(/^\/profiles\/media\/review\/([a-f0-9-]{36})(\/content)?$/);
  if(review){const role=await staff(req,a),row=db.prepare('SELECT * FROM profile_media WHERE id=?').get(review[1]);if(!row)throw new DomainError(404,'Media not found');
   if(review[2]&&req.method==='GET')return content(row,req);
   if(!review[2]&&req.method==='GET')return{...mediaView(row),account:row.account,history:db.prepare('SELECT reviewer,role,decision,reason,note,created_at FROM media_review_audit WHERE asset_id=? ORDER BY id DESC LIMIT 30').all(row.id)};
   if(!review[2]&&req.method==='POST'){
    if(row.account===a.sub)throw new DomainError(403,'Another reviewer must review your own submissions');
    const b=await json(req);if(!Number.isSafeInteger(b.version)||!['approve','reject'].includes(b.decision)||typeof b.note!=='string'||b.note.trim().length<5||b.note.length>1000||b.decision==='reject'&&!Object.hasOwn(mediaReasons,b.reason))throw new DomainError(400,'Choose a decision, current version, rejection reason when needed, and a review note');
    await checkAccountSession(req);a=actor(req);await staff(req,a);
    return tx(()=>{const current=db.prepare('SELECT * FROM profile_media WHERE id=?').get(row.id);if(!current||current.version!==b.version)throw new DomainError(409,'Another action changed this submission. Refresh before reviewing.');
     // Publishing remains an explicit owner choice, including after a reapproval.
     const now=new Date().toISOString(),reason=b.decision==='reject'?b.reason:'';
     db.prepare('UPDATE profile_media SET status=?,published=0,reason=?,reviewed_at=?,version=version+1 WHERE id=?').run(b.decision==='approve'?'approved':'rejected',reason,now,row.id);
     if(row.kind==='photo')resetIncompleteGallery(row.account);
     db.prepare('INSERT INTO media_review_audit(asset_id,owner,reviewer,role,decision,reason,note,created_at) VALUES(?,?,?,?,?,?,?,?)').run(row.id,row.account,a.sub,role,b.decision,reason,b.note.trim(),now);bump(row.account);return mediaView(db.prepare('SELECT * FROM profile_media WHERE id=?').get(row.id));
    });
   }
  }
  const gallery=p.match(/^\/profiles\/([A-Za-z0-9_-]{1,128})\/media$/);
  if(gallery&&req.method==='GET'){await readable(req,a,gallery[1]);return{items:publicMedia(db,gallery[1]),video:publicVideo(db,gallery[1]),voice:publicVoice(db,gallery[1])};}
  const file=p.match(/^\/profiles\/media\/([a-f0-9-]{36})\/content$/);
  if(file&&req.method==='GET'){
   const find=db.prepare('SELECT * FROM profile_media WHERE id=?');
   let row=find.get(file[1]);
   if(!canReadShared(row,a.sub))throw new DomainError(404,'Media unavailable');
   await readable(req,a,row.account);
   row=find.get(file[1]);
   if(!canReadShared(row,a.sub))throw new DomainError(404,'Media unavailable');
   return content(row,req);
  }
  throw new DomainError(404,'Photo route not found');
 };
 return Object.assign(route,{readable,staff,content,bump});
}

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import sharp from 'sharp';
import {fixtureToken} from './identity-fixture.mjs';

test('private profile photos: upload, review, sharing, protected delivery, export, removal and failure isolation',{timeout:120000},async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'solace-media-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[];
 const ports={gateway:20100,auth:20101,relationships:20102,profiles:20103,referrals:20104,membership:20105,global:20106,hospitality:20107,web:20108};
 const env={...process.env,TOKEN_SECRET:secret,MEDIA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:20108',HOST:'127.0.0.1',AUTH_URL:'http://127.0.0.1:20101',PROFILE_URL:'http://127.0.0.1:20103',RELATIONSHIP_URL:'http://127.0.0.1:20102',REFERRAL_URL:'http://127.0.0.1:20104',MEMBERSHIP_URL:'http://127.0.0.1:20105',GLOBAL_URL:'http://127.0.0.1:20106',HOSPITALITY_URL:'http://127.0.0.1:20107',GATEWAY_URL:'http://127.0.0.1:20100'};
 t.after(async()=>{stores.forEach(db=>db.close());const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep+'solace-media-'));await rm(directory,{recursive:true,force:true});});
 async function start(name,overrides={}){const c=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...env,PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(directory,name+'.sqlite'),...overrides}});children.push(c);let error='';c.stderr.on('data',v=>error+=v);for(let i=0;i<150;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/${name==='web'?'':'health'}`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(error);await new Promise(r=>setTimeout(r,25));}throw Error(error||'Startup failed');}
 async function stop(c){const done=new Promise(r=>c.once('exit',r));c.kill();await done;}
 let auth=await start('auth'),relationships=await start('relationships'),profiles=await start('profiles');for(const s of ['referrals','membership','global','hospitality','gateway','web'])await start(s);
 const open=name=>{const db=new DatabaseSync(path.join(directory,name+'.sqlite'));stores.push(db);return db;},authDb=open('auth'),profileDb=open('profiles'),relDb=open('relationships');
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:20108/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 const password='Fictional-photo-password-2026!';async function member(email,gender='woman'){const r=await call('auth/register',null,{email,password,gender,age:30});assert.equal(r.status,200);return{token:r.data.token,id:JSON.parse(Buffer.from(r.data.token.split('.')[0],'base64url')).sub};}
 const owner=await member('photo-owner@example.test'),peer=await member('photo-peer@example.test','man'),reviewer=await member('photo-reviewer@example.test'),support=await member('photo-support@example.test');
 for(const [u,gender]of[[owner,'woman'],[peer,'man']])fixtureToken(directory,secret,{sub:u.id,gender,verified:true});
 const basics={name:'Photo owner fixture',familyName:'PRIVATE FAMILY NAME',country:'NG'};
 assert.equal((await call('profiles/me/basics',null,basics,'PUT')).status,401);
 assert.equal((await call('profiles/me/basics',owner.token,{...basics,country:'XX'},'PUT')).status,400);
 const draft=await call('profiles/me/basics',owner.token,basics,'PUT');
 assert.equal(draft.status,200);assert.equal(draft.data.isDraft,true);assert.equal(draft.data.familyName,basics.familyName);
 assert.equal((await call('profiles/me',owner.token)).data.setupCountry,'NG');
 const corrected=await call('profiles/me/basics',owner.token,{...basics,country:'GH'},'PUT');
 assert.equal(corrected.data.details.country,'Ghana');
 assert.equal((await call('profiles/me',owner.token,{name:basics.name,bio:' Too short '},'PUT')).status,400);
 assert.equal((await call('profiles/me',owner.token)).data.isDraft,true);
 assert.ok(!(await call('profiles',peer.token)).data.some(profile=>profile.id===owner.id));
 assert.equal((await call('profiles/me',peer.token,{name:'Peer photo fixture',bio:'Fictional private photo integration member.',details:{city:'Lagos'},sharedFields:['city']},'PUT')).status,200);
 relDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(reviewer.id,'global_admin',new Date().toISOString());const nonMfa=reviewer.token;reviewer.token=fixtureToken(directory,secret,{sub:reviewer.id,mfa:true});support.token=fixtureToken(directory,secret,{sub:support.id,mfa:true});relDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(support.id,'support',new Date().toISOString());
 const raw=await sharp({create:{width:900,height:1100,channels:3,noise:{type:'gaussian',mean:128,sigma:35}}}).jpeg().withExif({IFD0:{Artist:'PRIVATE CAMERA OWNER'}}).toBuffer(),clientId=randomUUID();
 async function upload(token,bytes=raw,type='image/jpeg',client=randomUUID()){const r=await fetch('http://127.0.0.1:20108/api/profiles/me/media',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':type,'X-Upload-Id':client},body:bytes});return{status:r.status,data:await r.json()};}
 async function file(id,token,review=false){return fetch(`http://127.0.0.1:20108/api/profiles/media/${review?'review/':''}${id}/content`,{headers:token?{Authorization:'Bearer '+token}:{}});}
 async function addPhoto(color){const bytes=await sharp({create:{width:350,height:450,channels:3,background:color}}).png().toBuffer();return upload(owner.token,bytes,'image/png');}
 async function shareGallery(gallery,ids=gallery.items.filter(photo=>photo.status==='approved').map(photo=>photo.id)){
  return call('profiles/me/media/sharing',owner.token,{version:gallery.version,ids});
 }
 assert.equal((await upload(owner.token,Buffer.alloc(4194305))).status,413);assert.equal((await upload(owner.token,Buffer.from('<svg onload="evil()"/>'),'image/svg+xml')).status,415);assert.equal((await upload(owner.token,raw,'video/mp4')).status,415);
 let result=await upload(owner.token,raw,'image/jpeg',clientId);assert.equal(result.status,200);let first=result.data.items[0];assert.equal(first.status,'pending_review');assert.equal(first.published,false);assert.equal((await upload(owner.token,raw,'image/jpeg',clientId)).data.duplicate,true);assert.equal((await upload(owner.token,Buffer.from('changed'),'image/jpeg',clientId)).status,409);assert.equal((await upload(owner.token)).status,409);
 const complete=await call('profiles/me',owner.token,{name:basics.name,bio:'Fictional private photo integration member.',details:{city:'Lagos'},sharedFields:['city']},'PUT');
 assert.equal(complete.data.isDraft,false);assert.equal(complete.data.familyName,basics.familyName);
 const publicOwner=(await call('profiles',peer.token)).data.find(profile=>profile.id===owner.id);
 assert.ok(publicOwner);assert.ok(!Object.hasOwn(publicOwner,'familyName'));assert.ok(!Object.hasOwn(publicOwner,'setupCountry'));
 for(const u of [null,peer.token,support.token])assert.ok([401,404].includes((await file(first.id,u)).status));
 const owned=await file(first.id,owner.token);assert.equal(owned.status,200);assert.equal(owned.headers.get('content-type'),'image/webp');assert.equal(owned.headers.get('cache-control'),'no-store, private');assert.equal(owned.headers.get('cross-origin-resource-policy'),'same-origin');const normalized=Buffer.from(await owned.arrayBuffer());assert.ok(normalized.length>48*1024,'large photos use multiple encrypted chunks');assert.equal((await sharp(normalized).metadata()).exif,undefined);
 assert.equal((await call('profiles/media/review',nonMfa)).status,403);assert.equal((await call('profiles/media/review',support.token)).status,403);assert.equal((await call('profiles/media/review',reviewer.token)).data.items.length,1);assert.equal((await file(first.id,reviewer.token,true)).status,200);
 const serviceToken=fixtureToken(directory,secret,{sub:'profile-service',scope:'profile-media-access',viewer:peer.id,owner:owner.id});assert.equal((await file(first.id,serviceToken)).status,403);assert.equal((await fetch(env.PROFILE_URL+'/profiles/me/media',{headers:{Authorization:'Bearer '+serviceToken}})).status,403);
 const reviewBody={version:first.version,decision:'approve',note:'INTERNAL PHOTO REVIEW NOTE'};assert.equal((await call(`profiles/media/review/${first.id}`,reviewer.token,reviewBody)).status,200);assert.equal((await call(`profiles/media/review/${first.id}`,reviewer.token,reviewBody)).status,409);assert.equal((await file(first.id,peer.token)).status,404);
 first=(await call('profiles/me/media',owner.token)).data.items[0];authDb.prepare('UPDATE accounts SET verified=0 WHERE id=?').run(owner.id);assert.equal((await call(`profiles/me/media/${first.id}/sharing`,owner.token,{version:first.version,published:true})).status,403);authDb.prepare('UPDATE accounts SET verified=1 WHERE id=?').run(owner.id);
 assert.equal((await call(`profiles/me/media/${first.id}/sharing`,owner.token,{version:first.version,published:true})).status,409);
 const setupPhotos=['#a1b2c3','#c3a1b2'];
 for(const color of setupPhotos){
  result=await addPhoto(color);assert.equal(result.status,200);const photo=result.data.items.at(-1);
  assert.equal((await call(`profiles/media/review/${photo.id}`,reviewer.token,{version:photo.version,decision:'approve',note:'Fictional gallery photo reviewed.'})).status,200);
 }
 let current=(await call('profiles/me/media',owner.token)).data;
 assert.equal(current.maxPhotos,10);assert.equal(current.minSharedPhotos,3);assert.equal(current.galleryShared,false);
 assert.equal((await shareGallery(current,current.items.slice(0,2).map(photo=>photo.id))).status,400);
 assert.deepEqual((await call(`profiles/${owner.id}/media`,peer.token)).data.items,[]);
 profileDb.prepare('UPDATE profile_media SET published=1 WHERE id=?').run(first.id);
 assert.equal((await file(first.id,peer.token)).status,404,'Previously shared photos remain private below the minimum');
 assert.equal((await call('profiles',peer.token)).data.find(row=>row.id===owner.id).photos.length,0);
 result=await shareGallery(current);assert.equal(result.status,200);assert.equal(result.data.galleryShared,true);
 first=result.data.items[0];assert.equal((await file(first.id,peer.token)).status,200);
 assert.deepEqual((await call(`profiles/${owner.id}/media`,peer.token)).data.items.map(p=>p.id),result.data.items.map(p=>p.id));
 assert.equal((await call('profiles',peer.token)).data.find(row=>row.id===owner.id).photos.length,3);
 const retained=profileDb.prepare('SELECT shared_at,delete_after FROM media_originals WHERE asset_id=?').get(first.id);
 assert.equal(retained.delete_after,Date.parse(retained.shared_at)+90*86400000);
 profileDb.prepare('UPDATE media_originals SET delete_after=? WHERE asset_id=?').run(Date.now()-1,first.id);
 await call('profiles/me/media',owner.token);
 assert.equal(profileDb.prepare('SELECT count(*) AS n FROM media_original_chunks WHERE asset_id=?').get(first.id).n,0);
 assert.equal(profileDb.prepare('SELECT count(*) AS n FROM media_originals WHERE asset_id=?').get(first.id).n,0);
 const retainedPhoto=await file(first.id,peer.token);
 assert.equal(retainedPhoto.status,200);
 assert.deepEqual(Buffer.from(await retainedPhoto.arrayBuffer()),normalized);

 const prefs=(await call('profiles/me/discovery',owner.token)).data;await call('profiles/me/discovery',owner.token,{version:prefs.version,visibility:'hidden'},'PUT');assert.equal((await file(first.id,peer.token)).status,404);await call('profiles/me/discovery',owner.token,{version:prefs.version+1,visibility:'discoverable'},'PUT');
 const connection=(await call('relationships/connections',owner.token,{recipient:peer.id})).data.id;assert.ok(connection);await call(`relationships/connections/${connection}/accept`,peer.token,{});await call('profiles/me/discovery',owner.token,{version:prefs.version+2,visibility:'hidden'},'PUT');assert.equal((await file(first.id,peer.token)).status,200);
 // Live reviewer roles and version conflicts protect later withdrawal decisions.
 relDb.prepare("UPDATE staff_members SET role='support' WHERE account=?").run(reviewer.id);assert.equal((await call(`profiles/media/review/${first.id}`,reviewer.token,{version:first.version,decision:'reject',reason:'other',note:'A denied role change test.'})).status,403);relDb.prepare("UPDATE staff_members SET role='global_admin' WHERE account=?").run(reviewer.id);
 const rejected=await call(`profiles/media/review/${first.id}`,reviewer.token,{version:first.version,decision:'reject',reason:'personal_information',note:'INTERNAL PRIVATE NOTE WITHDRAWAL'});assert.equal(rejected.status,200);assert.equal(rejected.data.published,false);assert.equal((await file(first.id,peer.token)).status,404);
 current=(await call('profiles/me/media',owner.token)).data;first=current.items[0];
 assert.equal(current.galleryShared,false);assert.ok(current.items.every(photo=>!photo.published));
 assert.equal((await file(current.items[1].id,peer.token)).status,404,'An old image URL cannot bypass the gallery minimum');
 assert.equal((await file(current.items[1].id,owner.token)).status,200,'The owner can still view private photos');
 assert.equal((await call(`profiles/media/review/${first.id}`,reviewer.token,{version:first.version,decision:'approve',note:'Reviewed the same fictional photo again.'})).status,200);
 current=(await call('profiles/me/media',owner.token)).data;
 assert.equal((await shareGallery(current)).status,200);
 current=(await call('profiles/me/media',owner.token)).data;
 const lastShared=current.items.at(-1);
 assert.equal((await call(`profiles/me/media/${lastShared.id}/sharing`,owner.token,{version:lastShared.version,published:false})).data.galleryShared,false);
 assert.equal((await file(first.id,peer.token)).status,404);
 assert.equal((await shareGallery((await call('profiles/me/media',owner.token)).data)).status,200);
 await call(`relationships/connections/${connection}/block`,peer.token,{});assert.equal((await file(first.id,peer.token)).status,404);
 await stop(relationships);assert.equal((await file(first.id,reviewer.token,true)).status,503);relationships=await start('relationships');
 await stop(profiles);profiles=await start('profiles',{MEDIA_ENCRYPTION_KEY:''});assert.equal((await file(first.id,owner.token)).status,503);await stop(profiles);profiles=await start('profiles');assert.equal((await file(first.id,owner.token)).status,200);
 await stop(auth);assert.equal((await file(first.id,owner.token)).status,503);auth=await start('auth');
 for(const color of ['#b2c3a1','#773366','#336677','#12aacc','#be4d3a','#78af1b','#de6d8a']){
  result=await addPhoto(color);assert.equal(result.status,200);
 }
 result=await addPhoto('#c1c2c3');assert.equal(result.status,409);assert.match(result.data.error,/10 photos/);
 current=(await call('profiles/me/media',owner.token)).data;const ids=current.items.map(p=>p.id).reverse();assert.equal((await call('profiles/me/media/order',owner.token,{version:current.version,ids},'PUT')).status,200);assert.equal((await call('profiles/me/media/order',owner.token,{version:current.version,ids},'PUT')).status,409);
 await call('profiles/me',reviewer.token,{name:'Reviewer photo fixture',bio:'Fictional staff member photo ownership test.'},'PUT');const reviewerUpload=await upload(reviewer.token,await sharp({create:{width:350,height:450,channels:3,background:'#788899'}}).png().toBuffer(),'image/png');assert.equal(reviewerUpload.status,200);const ownReviewPhoto=reviewerUpload.data.items[0];assert.equal((await call(`profiles/media/review/${ownReviewPhoto.id}`,reviewer.token,{version:0,decision:'approve',note:'Attempted own-photo review must fail.'})).status,403);
 const exported=await call('auth/privacy/export',owner.token,{password});assert.equal(exported.status,200);assert.equal(exported.data.services.profiles.photos.length,10);const pieces=exported.data.services.profiles.photoFiles.filter(p=>p.assetId===first.id).sort((a,b)=>a.part-b.part).map(p=>Buffer.from(p.content,'base64'));assert.deepEqual(Buffer.concat(pieces),normalized);for(const excluded of ['INTERNAL PHOTO REVIEW NOTE','INTERNAL PRIVATE NOTE WITHDRAWAL',key,'PRIVATE CAMERA OWNER','payload'])assert.ok(!JSON.stringify(exported.data).includes(excluded),excluded);
 const job=(await call('auth/privacy/exports',owner.token,{password})).data.id,worker=fixtureToken(directory,secret,{sub:'export-worker',scope:'export-worker'});for(let i=0;i<40;i++){const r=await fetch(env.AUTH_URL+'/internal/exports/run',{method:'POST',headers:{Authorization:'Bearer '+worker,'Content-Type':'application/json'},body:'{}'});assert.equal(r.status,200);if(!(await r.json()).processed)break;}
 const downloaded=await fetch(`http://127.0.0.1:20108/api/auth/privacy/exports/${job}/download`,{method:'POST',headers:{Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify({password})});assert.equal(downloaded.status,200);const records=gunzipSync(Buffer.from(await downloaded.arrayBuffer())).toString().trimEnd().split('\n').map(JSON.parse);assert.equal(records.filter(r=>r.dataset==='photos').length,10);assert.ok(records.some(r=>r.dataset==='photoFiles'));
 const blob=profileDb.prepare('SELECT payload FROM profile_media_chunks WHERE asset_id=? LIMIT 1').get(first.id);assert.ok(!Buffer.from(blob.payload).includes(normalized.subarray(0,20)));profileDb.prepare('UPDATE profile_media_chunks SET payload=? WHERE asset_id=? AND part=0').run(Buffer.alloc(blob.payload.length),first.id);assert.equal((await file(first.id,owner.token)).status,503);profileDb.prepare('UPDATE profile_media_chunks SET payload=? WHERE asset_id=? AND part=0').run(blob.payload,first.id);
 current=(await call('profiles/me/media',owner.token)).data;first=current.items.find(p=>p.id===first.id);assert.equal((await call(`profiles/me/media/${first.id}/remove`,peer.token,{version:first.version})).status,404);assert.equal((await call(`profiles/me/media/${first.id}/remove`,owner.token,{version:first.version-1})).status,409);assert.equal((await call(`profiles/me/media/${first.id}/remove`,owner.token,{version:first.version})).status,200);assert.equal((await file(first.id,owner.token)).status,404);assert.equal((await upload(owner.token,raw,'image/jpeg',clientId)).status,410);assert.equal(profileDb.prepare('SELECT count(*) AS n FROM profile_media_chunks WHERE asset_id=?').get(first.id).n,0);
 assert.equal((await call('auth/privacy/deletion',owner.token,{password,confirmation:'REQUEST ACCOUNT DELETION'})).status,200);const remaining=(await call('profiles/me/media',owner.token));assert.equal(remaining.status,401);assert.equal((await call(`profiles/${owner.id}/media`,peer.token)).status,404);
 for(let i=0;i<11;i++)profileDb.prepare('INSERT INTO media_upload_requests VALUES(?,?,?,?,?)').run(peer.id,randomUUID(),'quota-fixture',randomUUID(),new Date().toISOString());
 const quotaPhoto=await upload(peer.token,raw);assert.equal(quotaPhoto.status,200);const qp=quotaPhoto.data.items[0];await call(`profiles/me/media/${qp.id}/remove`,peer.token,{version:qp.version});assert.equal((await upload(peer.token,raw)).status,429);
 // Queue pagination remains bounded and never repeats a row across its cursor.
 for(let i=0;i<25;i++)profileDb.prepare('INSERT INTO profile_media(id,account,position,width,height,bytes,hash,created_at) VALUES(?,?,0,300,400,1,?,?)').run(randomUUID(),'review-pagination-fixture','hash-'+i,new Date().toISOString());
 const page1=(await call('profiles/media/review',reviewer.token)).data;assert.equal(page1.items.length,20);assert.ok(page1.nextCursor);const page2=(await call('profiles/media/review?after='+page1.nextCursor,reviewer.token)).data;assert.ok(page2.items.length>0&&page2.items.length<=20);assert.ok(page2.items.every(r=>!page1.items.some(p=>p.id===r.id)));assert.equal((await call('profiles/media/review?after=bad',reviewer.token)).status,400);profileDb.prepare('DELETE FROM profile_media WHERE account=?').run('review-pagination-fixture');

});

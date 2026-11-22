import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {syntheticWave} from './voice-fixture.mjs';
import {privateExport} from '../services/privacy-export.mjs';

test('profile voice stays private through encoding, review, sharing and withdrawal',{timeout:45000},async t=>{
 const directory=await mkdtemp(path.join(tmpdir(),'solace-profile-voice-'));
 const secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[];
 const ports={gateway:21250,auth:21251,relationships:21252,profiles:21253,membership:21255,web:21258};
 const origin=name=>'http://127.0.0.1:'+ports[name];
 const env={...process.env,TOKEN_SECRET:secret,MEDIA_ENCRYPTION_KEY:key,MFA_ENCRYPTION_KEY:key,
  AUTH_URL:origin('auth'),PROFILE_URL:origin('profiles'),RELATIONSHIP_URL:origin('relationships'),
  MEMBERSHIP_URL:origin('membership'),GATEWAY_URL:origin('gateway'),HOST:'127.0.0.1',WEB_PORT:String(ports.web),
  CALLS_MODE:'off',BILLING_MODE:'off',IDENTITY_MODE:'off'};
 const stores=[];
 t.after(async()=>{
  stores.forEach(db=>db.close());
  const exits=children.filter(child=>child.exitCode===null&&child.signalCode===null).map(child=>new Promise(resolve=>child.once('exit',resolve)));
  children.forEach(child=>child.kill());
  await Promise.all(exits);
  assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir())+path.sep+'solace-profile-voice-'));
  await rm(directory,{recursive:true,force:true});
 });
 async function start(name){
  const child=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{
   windowsHide:true,stdio:['ignore','pipe','pipe'],
   env:{...env,PORT:String(ports[name]),DB_PATH:path.join(directory,name+'.sqlite')},
  });
  children.push(child);
  let error='';
  child.stderr.on('data',value=>error+=value);
  for(let attempt=0;attempt<150;attempt++){
   try{if((await fetch(origin(name)+(name==='web'?'/':'/health'))).ok)return;}catch{}
   if(child.exitCode!==null)throw Error(error);
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  throw Error(error||'Fixture service failed to start');
 }
 await Promise.all(Object.keys(ports).map(start));
 const account=claims=>fixtureToken(directory,secret,claims);
 const owner=account({sub:'voice-owner',verified:true,gender:'woman'});
 const viewer=account({sub:'voice-viewer',verified:true,gender:'man'});
 const unverified=account({sub:'unverified-voice-viewer',gender:'man'});
 const staff=account({sub:'voice-staff',mfa:true});
 const noMfa=account({sub:'voice-staff'});
 const rel=new DatabaseSync(path.join(directory,'relationships.sqlite'));
 const profile=new DatabaseSync(path.join(directory,'profiles.sqlite'));
 stores.push(rel,profile);
 rel.prepare("INSERT INTO staff_members VALUES('voice-staff','security',?)").run(new Date().toISOString());
 const base='/api/profiles/me/voice-introduction';
 async function json(route,token,body,method=body?'POST':'GET'){
  const result=await fetch(origin('web')+'/api/'+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:body?JSON.stringify(body):undefined});
  return{status:result.status,data:await result.json()};
 }
 const file=syntheticWave(30),uploadId=randomUUID();
 const content=(id,token,review=false)=>fetch(origin('web')+`/api/profiles/media/${review?'review/':''}${id}/content`,{
  headers:token?{Authorization:'Bearer '+token}:{},
 });
 async function upload({bytes=file,token=owner,id=uploadId,mime='audio/wav',consent='profile-voice-review-v1'}={}){
  const response=await fetch(origin('web')+base,{method:'POST',headers:{
   Authorization:'Bearer '+token,'Content-Type':mime,'X-Upload-Id':id,'X-Voice-Consent':consent,
  },body:bytes});
  return{status:response.status,data:await response.json()};
 }
 assert.equal((await upload()).status,409);
 await json('profiles/me',owner,{name:'Fictional owner',bio:'Fictional profile voice introduction fixture.'},'PUT');
 await json('profiles/me',viewer,{name:'Fictional viewer',bio:'Fictional profile voice introduction fixture.'},'PUT');
 assert.equal((await upload({consent:''})).status,400);
 assert.equal((await upload({mime:'video/mp4'})).status,415);
 assert.equal((await upload({mime:'audio/mp4'})).status,400);
 assert.equal((await upload({bytes:syntheticWave(30.1)})).status,400);
 const stored=await upload();
 assert.equal(stored.status,200,JSON.stringify(stored.data));
 let item=stored.data.item;
 assert.equal(item.status,'pending_review');
 assert.ok(item.duration>29&&item.duration<=30);
 assert.equal(item.published,false);
 assert.equal((await upload()).data.duplicate,true);
 assert.equal((await upload({bytes:syntheticWave(2)})).status,409);
 assert.equal((await upload({id:randomUUID()})).status,409);
 assert.equal((await content(item.id)).status,401);
 assert.equal((await content(item.id,viewer)).status,404);
 const own=await content(item.id,owner);
 assert.equal(own.headers.get('content-type'),'audio/mp4');
 assert.equal(own.headers.get('cache-control'),'no-store, private');
 const audio=Buffer.from(await own.arrayBuffer());
 assert.ok(audio.length>100&&audio.length<=256000);
 assert.notDeepEqual(audio,file);
 assert.equal(audio.toString('ascii',4,8),'ftyp');
 assert.equal(profile.prepare('SELECT count(*) n FROM media_originals WHERE asset_id=?').get(item.id).n,0);
 assert.deepEqual(await readdir(path.join(directory,'voice-work')),[]);
 const cipher=Buffer.from(profile.prepare('SELECT payload FROM profile_media_chunks WHERE asset_id=?').get(item.id).payload);
 assert.ok(!cipher.includes(audio.subarray(0,32)));
 assert.equal((await json('profiles/media/review?kind=voice',noMfa)).status,403);
 assert.equal((await json('profiles/media/review?kind=voice',staff)).data.items[0].id,item.id);
 assert.equal((await content(item.id,staff,true)).status,200);
 const approve=await json('profiles/media/review/'+item.id,staff,{version:item.version,decision:'approve',note:'Private fictional moderation note'});
 assert.equal(approve.status,200);
 assert.equal(approve.data.published,false);
 const sharing='profiles/me/media/'+item.id+'/sharing';
 assert.equal((await content(item.id,viewer)).status,404);
 await json(sharing,owner,{version:approve.data.version,published:true});
 assert.equal((await content(item.id,unverified)).status,404);
 assert.equal((await content(item.id,viewer)).status,200);
 assert.equal((await json('profiles/voice-owner/media',viewer)).data.voice.id,item.id);
 assert.equal((await json('profiles',viewer)).data.find(member=>member.id==='voice-owner').voice.id,item.id);
 let prefs=(await json('profiles/me/discovery',owner)).data;
 await json('profiles/me/discovery',owner,{...prefs,visibility:'hidden'},'PUT');
 assert.equal((await content(item.id,viewer)).status,404);
 rel.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('voice-profile-fixture','voice-owner','voice-viewer','accepted')").run();
 assert.equal((await content(item.id,viewer)).status,200);
 assert.equal((await json('relationships/connections/voice-profile-fixture/profile',viewer)).data.member.voice.id,item.id);
 await json('relationships/connections/voice-profile-fixture/block',viewer,{});
 assert.equal((await content(item.id,viewer)).status,404);
 item=(await json('profiles/me/voice-introduction',owner)).data.item;
 const oldKey=process.env.MEDIA_ENCRYPTION_KEY;
 process.env.MEDIA_ENCRYPTION_KEY=key;
 try{
  const data=privateExport(profile,'profiles','voice-owner');
  assert.deepEqual(Buffer.concat(data.datasets.profileVoiceFiles.map(row=>Buffer.from(row.content,'base64'))),audio);
  assert.equal(data.datasets.profileVoiceUploads[0].consent_version,'profile-voice-review-v1');
  assert.ok(!JSON.stringify(data).includes('Private fictional moderation note'));
 }finally{
  if(oldKey===undefined)delete process.env.MEDIA_ENCRYPTION_KEY;
  else process.env.MEDIA_ENCRYPTION_KEY=oldKey;
 }
 const withdrawn=await json('profiles/media/review/'+item.id,staff,{version:item.version,decision:'reject',reason:'other',note:'Withdrawn in fictional review'});
 assert.equal(withdrawn.data.published,false);
 assert.equal((await json(sharing,owner,{version:withdrawn.data.version,published:true})).status,403);
 assert.equal((await json('profiles/me/media/'+item.id+'/remove',owner,{version:withdrawn.data.version})).status,200);
 assert.equal((await content(item.id,owner)).status,404);
 assert.equal((await upload()).status,410);
});

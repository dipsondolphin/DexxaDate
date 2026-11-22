import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,open,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {videoFixture} from './video-fixture.mjs';
import {normalizeVideo,probeVideo,describeVideo} from '../services/video-normalize.mjs';
import {initProfileMedia,encryptMediaChunk} from '../services/media-store.mjs';
import {storeOriginal,markOriginalShared,expireOriginals,originalRetentionMs,decodeOriginal} from '../services/media-originals.mjs';

test('real video encoding enforces 30 seconds, 2 MB, 480p, 24 fps, codecs and clean metadata',{timeout:90000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'solace-video-codec-')),oldPath=process.env.DB_PATH;process.env.DB_PATH=path.join(dir,'profiles.sqlite');
 try{
  const fixture=await videoFixture(dir,{duration:30,width:1280,height:720,name:'thirty-second-original'});assert.ok(fixture.bytes.length<33554432);const sourceTags=JSON.stringify(await probeVideo(fixture.file));assert.ok(sourceTags.includes('PRIVATE ORIGINAL'));assert.ok(sourceTags.includes('PRIVATE STREAM'));const result=await normalizeVideo(h=>h.write(fixture.bytes));assert.ok(result.data.length<=2000000);assert.ok(result.probe.durationSeconds<=30);assert.equal(result.probe.width,854);assert.equal(result.probe.height,480);assert.equal(result.probe.frameRate,24);assert.equal(result.probe.videoCodec,'h264');assert.equal(result.probe.audioCodec,'aac');assert.ok(!JSON.stringify(result.probe).includes('PRIVATE ORIGINAL'));const checked=path.join(dir,'checked-output.mp4');await writeFile(checked,result.data);const checkedProbe=await probeVideo(checked);assert.ok(!JSON.stringify(checkedProbe).includes('PRIVATE ORIGINAL'));assert.ok(!JSON.stringify(checkedProbe).includes('PRIVATE STREAM'));
  const portrait=await videoFixture(dir,{duration:1,width:720,height:1280,audio:false,name:'portrait'}),p=await normalizeVideo(h=>h.write(portrait.bytes));assert.equal(p.probe.width,480);assert.equal(p.probe.height,854);assert.equal(p.probe.audioCodec,null);
  const webm=await videoFixture(dir,{duration:1,width:640,height:360,format:'webm',name:'webm-source'});assert.equal((await normalizeVideo(h=>h.write(webm.bytes))).probe.videoCodec,'h264');
  const long=await videoFixture(dir,{duration:31,width:160,height:90,audio:false,name:'too-long'});await assert.rejects(normalizeVideo(h=>h.write(long.bytes)),/30 seconds/);
  await assert.rejects(normalizeVideo(h=>h.write(Buffer.from('not a video'))),/safely decoded/);const abort=new AbortController();abort.abort();await assert.rejects(normalizeVideo(h=>h.write(fixture.bytes),{signal:abort.signal}),/cancelled/);
  assert.deepEqual(await readdir(path.join(dir,'video-work')),[]);
 }finally{if(oldPath===undefined)delete process.env.DB_PATH;else process.env.DB_PATH=oldPath;assert.ok(path.resolve(dir).startsWith(path.resolve(tmpdir())+path.sep+'solace-video-codec-'));await rm(dir,{recursive:true,force:true});}
});
test('originals expire 90 days after first sharing without deleting the optimized copy',()=>{
 const old=process.env.MEDIA_ENCRYPTION_KEY;process.env.MEDIA_ENCRYPTION_KEY=randomBytes(32).toString('hex');const db=new DatabaseSync(':memory:');
 try{initProfileMedia(db);const raw=Buffer.from('OWN ORIGINAL DATA');db.prepare('INSERT INTO profile_media(id,account,position,width,height,bytes,hash,created_at) VALUES(?,?,0,400,300,1,?,?)').run('asset','owner','hash','date');storeOriginal(db,{id:'asset',account:'owner',kind:'photo',raw});const initial=db.prepare('SELECT * FROM media_originals').get();assert.equal(initial.shared_at,null);assert.ok(initial.delete_after>Date.now()+originalRetentionMs-5000);
  const firstShare=Date.now()+86400000;markOriginalShared(db,'asset',firstShare);const shared=db.prepare('SELECT * FROM media_originals').get();assert.equal(shared.delete_after,firstShare+originalRetentionMs);markOriginalShared(db,'asset',firstShare+86400000);assert.equal(db.prepare('SELECT delete_after FROM media_originals').get().delete_after,shared.delete_after);
  const chunk=db.prepare('SELECT c.*,o.context FROM media_original_chunks c JOIN media_originals o ON o.asset_id=c.asset_id').get();assert.ok(!Buffer.from(chunk.payload).includes(raw));assert.equal(Buffer.from(decodeOriginal(chunk).content,'base64').toString(),raw.toString());
  expireOriginals(db,shared.delete_after-1);assert.equal(db.prepare('SELECT count(*) AS n FROM media_originals').get().n,1);expireOriginals(db,shared.delete_after);assert.equal(db.prepare('SELECT count(*) AS n FROM media_original_chunks').get().n,0);assert.equal(db.prepare('SELECT count(*) AS n FROM profile_media').get().n,1);
  storeOriginal(db,{id:'unshared',account:'owner',kind:'photo',raw});const due=db.prepare('SELECT delete_after FROM media_originals').get().delete_after;markOriginalShared(db,'unshared',due+1);assert.equal(db.prepare('SELECT count(*) AS n FROM media_originals').get().n,0,'an expired unshared original cannot be revived');
 }finally{db.close();if(old===undefined)delete process.env.MEDIA_ENCRYPTION_KEY;else process.env.MEDIA_ENCRYPTION_KEY=old;}
});

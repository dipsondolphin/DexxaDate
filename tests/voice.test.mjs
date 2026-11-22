import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {syntheticWave} from './voice-fixture.mjs';
import {normalizeVoice,describeVoice} from '../services/voice-normalize.mjs';
import {initVoice,encryptVoice,decryptVoice,voicePolicy,expireVoice} from '../services/voice-store.mjs';

test('voice encryption is authenticated and bound to note, owner and chunk; unshared clips expire',()=>{
 const old=process.env.VOICE_ENCRYPTION_KEY;process.env.VOICE_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 try{const payload=encryptVoice(Buffer.from('test-only-audio'),'note','owner',0),row={asset_id:'note',account:'owner',part:0,payload};assert.equal(decryptVoice(row).toString(),'test-only-audio');assert.ok(!payload.includes(Buffer.from('test-only-audio')));const tampered=Buffer.from(payload);tampered[14]^=1;for(const change of [{account:'other'},{part:1},{asset_id:'another'},{payload:tampered}])assert.throws(()=>decryptVoice({...row,...change}));
 const db=new DatabaseSync(':memory:');initVoice(db);db.prepare("INSERT INTO voice_notes(id,owner,connection_id,client_id,source_hash,input_mime,hash,bytes,duration,consent_version,consent_at,created_at,expires_at) VALUES('note','owner','c','client','hash','audio/wav','hash',15,1,'notice','now','now',1)").run();db.prepare('INSERT INTO voice_payloads VALUES(?,?,?,?)').run('note','owner',0,payload);expireVoice(db,2);assert.equal(db.prepare('SELECT status FROM voice_notes').get().status,'expired');assert.equal(db.prepare('SELECT count(*) n FROM voice_payloads').get().n,0);db.close();
 }finally{if(old===undefined)delete process.env.VOICE_ENCRYPTION_KEY;else process.env.VOICE_ENCRYPTION_KEY=old;}
});

test('real voice encoding enforces audio-only AAC, size/duration, metadata removal and work cleanup',{timeout:60000},async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'solace-voice-encoding-')),previous=process.env.DB_PATH;process.env.DB_PATH=path.join(root,'relationships.sqlite');
 t.after(async()=>{if(previous===undefined)delete process.env.DB_PATH;else process.env.DB_PATH=previous;assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-voice-encoding-'));await rm(root,{recursive:true,force:true});});
 const result=await normalizeVoice(syntheticWave(30));assert.ok(result.data.length<=voicePolicy.output);assert.ok(result.duration>29&&result.duration<=30.05);assert.ok(!result.data.includes(Buffer.from('WAVEfmt')));assert.deepEqual(await readdir(path.join(root,'voice-work')),[]);
 await assert.rejects(normalizeVoice(syntheticWave(30.2)),/30 seconds/);await assert.rejects(normalizeVoice(Buffer.from('<svg onload="invalid"/>')));assert.deepEqual(await readdir(path.join(root,'voice-work')),[]);
 const sample={streams:[{codec_type:'audio',codec_name:'aac',channels:1,sample_rate:'24000'}],format:{format_name:'mov,mp4',duration:'1'}};assert.equal(describeVoice(sample,{output:true}).codec,'aac');assert.throws(()=>describeVoice({...sample,streams:[...sample.streams,{codec_type:'video',codec_name:'h264'}]}));assert.throws(()=>describeVoice({...sample,streams:[{...sample.streams[0],channels:8}]}));
});

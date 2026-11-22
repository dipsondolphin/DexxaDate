import {initProfileMedia} from '../services/media-store.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {initExportSnapshots,captureSnapshot,snapshotPage,verifyExportPage,expireSnapshots} from '../services/export-snapshot.mjs';
import {initErasureFence} from '../services/erasure-fence.mjs';
test('export snapshots page beyond 1000 rows, remain immutable, authenticate encryption and expire',async()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec("CREATE TABLE profiles(id TEXT,name TEXT,bio TEXT,gender TEXT,details TEXT,shared_fields TEXT,discovery_visibility TEXT,family_name TEXT DEFAULT '',setup_country TEXT DEFAULT '',is_draft INTEGER DEFAULT 0);CREATE TABLE discovery_passes(account TEXT,subject TEXT,created_at TEXT);");
 process.env.TOKEN_SECRET ||= randomBytes(48).toString('hex');
 const {savedProfiles}=await import('../services/saved-profiles.mjs');
 savedProfiles(db,{});
 db.prepare('INSERT INTO profiles(id,name,bio,gender,details,shared_fields,discovery_visibility,family_name) VALUES(?,?,?,?,?,?,?,?)').run('owner','PRIVATE SNAPSHOT NAME','PRIVATE BODY','woman','{"allergies":"PRIVATE ALLERGY"}','[]','discoverable','PRIVATE FAMILY NAME');
 const insert=db.prepare('INSERT INTO discovery_passes VALUES(?,?,?)');for(let i=0;i<1205;i++)insert.run('owner','subject-'+i,'2026-11-06');insert.run('peer','PRIVATE OTHER MEMBER','2026-11-06');
 initProfileMedia(db);initExportSnapshots(db);const key=randomBytes(32).toString('hex');db.exec('BEGIN');const s=captureSnapshot(db,'profiles','owner','job',key,Date.now()+10000);db.exec('COMMIT');assert.equal(s.datasets.hiddenSuggestions,1205);assert.ok(s.pages>12);
 db.prepare("UPDATE profiles SET name='CHANGED AFTER SNAPSHOT'").run();insert.run('owner','late-record','2026-11-06');assert.deepEqual(captureSnapshot(db,'profiles','owner','job',key,Date.now()+10000),s);
 let raw='';for(let i=0;i<s.pages;i++){const p=snapshotPage(db,'job',i);assert.ok(!Buffer.from(p.payload,'base64').includes(Buffer.from('PRIVATE')));raw+=verifyExportPage(p,key,'job','profiles').raw.toString();}
 assert.ok(raw.includes('PRIVATE SNAPSHOT NAME'));assert.ok(raw.includes('PRIVATE FAMILY NAME'));assert.ok(!raw.includes('CHANGED AFTER SNAPSHOT'));assert.ok(!raw.includes('PRIVATE OTHER MEMBER'));assert.ok(!raw.includes('late-record'));
 const p=snapshotPage(db,'job',0);assert.throws(()=>verifyExportPage(p,key,'other-job','profiles'));assert.throws(()=>verifyExportPage(p,randomBytes(32).toString('hex'),'job','profiles'));assert.throws(()=>verifyExportPage({...p,hash:'0'.repeat(64)},key,'job','profiles'));
 db.prepare('UPDATE privacy_export_snapshots SET expires_at=0').run();expireSnapshots(db);assert.equal(db.prepare('SELECT count(*) AS n FROM privacy_export_pages').get().n,0);
 db.prepare('UPDATE profiles SET bio=?').run('X'.repeat(128*1024));db.exec('BEGIN');assert.throws(()=>captureSnapshot(db,'profiles','owner','oversize',key,Date.now()+1000),/safety limit/);db.exec('ROLLBACK');assert.equal(db.prepare('SELECT count(*) AS n FROM privacy_export_pages').get().n,0);
 initErasureFence(db,'profiles');db.prepare('INSERT INTO privacy_erasure_receipts VALUES(?,?,?,?)').run('hash','erase-job','date','owner');assert.throws(()=>db.prepare('INSERT INTO privacy_export_snapshots VALUES(?,?,?,?)').run('resurrect','owner',100,'{}'),/erased_account_write_denied/);
 }finally{db.close();}
});

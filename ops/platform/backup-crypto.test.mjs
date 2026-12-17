import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,unlink,rmdir,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {Readable} from 'node:stream';
import {encryptBackup,decryptBackup} from './backup-crypto.mjs';
test('authenticated encryption restores exact binary bytes and leaves existing output intact',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'dexxa-backup-test-')),archive=join(folder,'archive'),plain=join(folder,'restored'),key=randomBytes(32).toString('hex'),bytes=randomBytes(1024*1024);
 try{
  await encryptBackup(Readable.from([bytes.subarray(0,500),bytes.subarray(500)]),archive,key);
  const cipher=await readFile(archive);assert(!cipher.includes(bytes.subarray(0,64)));
  await decryptBackup(archive,plain,key);assert.deepEqual(await readFile(plain),bytes);
  await assert.rejects(encryptBackup(Readable.from([Buffer.from('changed')]),archive,key));assert.deepEqual(await readFile(archive),cipher);
  await assert.rejects(decryptBackup(archive,plain,key));assert.deepEqual(await readFile(plain),bytes);
 }finally{await unlink(archive).catch(()=>{});await unlink(plain).catch(()=>{});await rmdir(folder);}
});
test('wrong keys and tampered ciphertext fail authentication and remove partial plaintext',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'dexxa-backup-test-')),archive=join(folder,'archive'),plain=join(folder,'restored'),key=randomBytes(32).toString('hex');
 try{
  await encryptBackup(Readable.from([Buffer.from('private database snapshot')]),archive,key);
  await assert.rejects(decryptBackup(archive,plain,randomBytes(32).toString('hex')));await assert.rejects(access(plain));
  const bytes=await readFile(archive);bytes[22]^=1;await writeFile(archive,bytes);
  await assert.rejects(decryptBackup(archive,plain,key));await assert.rejects(access(plain));
 }finally{await unlink(archive).catch(()=>{});await unlink(plain).catch(()=>{});await rmdir(folder);}
});
test('empty streams round-trip without weakening authentication',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'dexxa-backup-test-')),archive=join(folder,'archive'),plain=join(folder,'restored'),key=randomBytes(32).toString('hex');
 try{await encryptBackup(Readable.from([]),archive,key);await decryptBackup(archive,plain,key);assert.equal((await readFile(plain)).length,0);}
 finally{await unlink(archive).catch(()=>{});await unlink(plain).catch(()=>{});await rmdir(folder);}
});

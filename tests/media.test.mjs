import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import sharp from 'sharp';
import {normalizePhoto} from '../services/media-normalize.mjs';
import {encryptMediaChunk,decryptMediaChunk} from '../services/media-store.mjs';
import {assertVideoOutput} from '../services/video-policy.mjs';
test('photo normalization strips metadata, rotates, bounds dimensions and rejects unsafe formats',async()=>{
 const raw=await sharp({create:{width:1800,height:1600,channels:3,background:'#d9a99e'}}).jpeg().withExif({IFD0:{Artist:'PRIVATE CAMERA OWNER',Orientation:'6'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'6/1 30/1 0/1'}}).withMetadata({orientation:6}).toBuffer();
 assert.equal((await sharp(raw).metadata()).orientation,6);const result=await normalizePhoto(raw,'image/jpeg'),info=await sharp(result.data).metadata();assert.equal(info.format,'webp');assert.ok(info.width<=1600&&info.height<=1600);assert.ok(info.height>info.width,'EXIF orientation is applied before metadata is removed');assert.equal(info.exif,undefined);assert.equal(info.xmp,undefined);assert.equal(info.icc,undefined);assert.ok(!result.data.includes(Buffer.from('PRIVATE CAMERA OWNER')));
 await assert.rejects(normalizePhoto(raw,'image/png'),/correct file type/);await assert.rejects(normalizePhoto(Buffer.from('<svg onload="evil()"/>'),'image/svg+xml'),/Choose a JPG/);await assert.rejects(normalizePhoto(Buffer.from('not a photo'),'image/jpeg'),/safely decoded/);await assert.rejects(normalizePhoto(raw.subarray(0,70),'image/jpeg'),/safely decoded/);
 const tiny=await sharp({create:{width:32,height:32,channels:3,background:'#fff'}}).png().toBuffer();await assert.rejects(normalizePhoto(tiny,'image/png'),/128 pixels/);
 const huge=await sharp({create:{width:4000,height:4000,channels:3,background:'#fff'}}).png().toBuffer();await assert.rejects(normalizePhoto(huge,'image/png'),/12 megapixels/);
 const frames=Buffer.alloc(128*256*3);frames.fill(255,128*128*3);const animated=await sharp(frames,{raw:{width:128,height:256,channels:3,pageHeight:128}}).webp({loop:0,delay:[100,100]}).toBuffer();assert.equal((await sharp(animated,{animated:true}).metadata()).pages,2);await assert.rejects(normalizePhoto(animated,'image/webp'),/still photo/);
});
test('private photo chunks authenticate account, asset, part and content',()=>{
 const old=process.env.MEDIA_ENCRYPTION_KEY;process.env.MEDIA_ENCRYPTION_KEY=randomBytes(32).toString('hex');try{
 const raw=Buffer.from('PRIVATE PHOTO BYTES'),row={asset_id:'asset',account:'owner',part:0,payload:encryptMediaChunk(raw,'asset','owner',0)};assert.deepEqual(decryptMediaChunk(row),raw);assert.ok(!row.payload.includes(raw));
 for(const altered of [{account:'other'},{asset_id:'other'},{part:1},{payload:Buffer.from(row.payload.map((v,i)=>i===20?v^1:v))}])assert.throws(()=>decryptMediaChunk({...row,...altered}));
 }finally{if(old===undefined)delete process.env.MEDIA_ENCRYPTION_KEY;else process.env.MEDIA_ENCRYPTION_KEY=old;}
});
test('video output policy is at most 30 seconds, 2 MB, 480p and 24 fps',()=>{
 const probe={durationSeconds:30,width:854,height:480,frameRate:24,container:'mp4',videoCodec:'h264',audioCodec:'aac'};assert.equal(assertVideoOutput(probe,2000000),true);assert.equal(assertVideoOutput({...probe,width:480,height:854,audioCodec:null},1000000),true);
 assert.throws(()=>assertVideoOutput(probe,2000001),/2 MB/);for(const bad of [{durationSeconds:30.001},{durationSeconds:NaN},{width:855},{height:481},{frameRate:25},{container:'webm'},{videoCodec:'hevc'},{audioCodec:'opus'}])assert.throws(()=>assertVideoOutput({...probe,...bad},2000000));
});

import {expireDateSafety} from './date-safety-store.mjs';
import {expireChatPhotos} from './chat-photo-store.mjs';
import {expireVoice} from './voice-store.mjs';
import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {exportQueries,decodeExportRow} from './privacy-export.mjs';
import {DomainError} from './domain.mjs';
import {expireOriginals} from './media-originals.mjs';
import {platformExportDatasets,platformPrivacyOrigin} from './platform-privacy.mjs';

export const exportServices=['auth','profiles','relationships','referrals','membership','hospitality',...(platformPrivacyOrigin()?['platform']:[])];
const datasetNames=service=>service==='platform'?platformExportDatasets:Object.keys(exportQueries[service]||{});
export const exportTTL=24*60*60*1000;
export const exportStoreLimit=service=>(service==='profiles'?96:16)*1024*1024;
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function seal(value,key,aad){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);c.setAAD(Buffer.from(aad));return Buffer.concat([iv,c.update(value),c.final(),c.getAuthTag()]);}
export function open(value,key,aad){const b=Buffer.from(value),d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);}
export const pageAAD=(job,service,page)=>`solace-export-v2|${job}|${service}|${page}`;
export function validSnapshotSummary(s,account,job,service,expiresAt){
 let names=datasetNames(service);
 // Exports captured before browser enrollment lack its dataset.
 if(service==='auth'&&s?.datasets&&!Object.hasOwn(s.datasets,'rememberedBrowsers')){
  names=names.filter(name=>name!=='rememberedBrowsers');
 }
 // Relationship snapshots captured before date safety lack its datasets.
 const dateDatasets=['dateSafetyPlans','trustedDateContacts','trustedContactRoles'];
 if(service==='relationships'&&s?.datasets&&dateDatasets.every(name=>!Object.hasOwn(s.datasets,name))){
  names=names.filter(name=>!dateDatasets.includes(name));
 }
 if(service==='relationships'&&s?.datasets){
  const added=['supportMessages','conversationOrganization'];
  names=names.filter(name=>!added.includes(name)||Object.hasOwn(s.datasets,name));
 }
 if(service==='membership'&&s?.datasets&&!Object.hasOwn(s.datasets,'savedSearches')){
  names=names.filter(name=>name!=='savedSearches');
 }
 if(service==='profiles'&&s?.datasets&&!Object.hasOwn(s.datasets,'savedProfiles')){
  names=names.filter(name=>name!=='savedProfiles');
 }
 if(service==='hospitality'&&s?.datasets){
  const added=['bookingAvailability','hostedEvents','eventRegistrations'];
  names=names.filter(name=>!added.includes(name)||Object.hasOwn(s.datasets,name));
 }
 return Boolean(s&&s.account===account&&s.job===job&&s.service===service&&s.expiresAt===expiresAt&&Number.isFinite(Date.parse(s.snapshotAt))&&Number.isSafeInteger(s.pages)&&s.pages>=0&&s.pages<=4096&&Number.isSafeInteger(s.bytes)&&s.bytes>=0&&s.bytes<=exportStoreLimit(service)&&Number.isSafeInteger(s.records)&&s.records>=0&&s.datasets&&typeof s.datasets==='object'&&!Array.isArray(s.datasets)&&Object.keys(s.datasets).length===names.length&&names.every(k=>Number.isSafeInteger(s.datasets[k])&&s.datasets[k]>=0)&&Object.values(s.datasets).reduce((n,v)=>n+v,0)===s.records);
}
export function initExportSnapshots(db){
 db.exec(`PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS privacy_export_snapshots(job TEXT PRIMARY KEY,account TEXT NOT NULL,expires_at INTEGER NOT NULL,summary TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS privacy_export_pages(job TEXT NOT NULL,account TEXT NOT NULL,page INTEGER NOT NULL,payload BLOB NOT NULL,hash TEXT NOT NULL,bytes INTEGER NOT NULL,records INTEGER NOT NULL,PRIMARY KEY(job,page));
 CREATE INDEX IF NOT EXISTS export_snapshot_expiry ON privacy_export_snapshots(expires_at);`);
}
export function dropSnapshot(db,job){db.prepare('DELETE FROM privacy_export_pages WHERE job=?').run(job);db.prepare('DELETE FROM privacy_export_snapshots WHERE job=?').run(job);}
export function expireSnapshots(db){db.prepare('DELETE FROM privacy_export_pages WHERE job IN (SELECT job FROM privacy_export_snapshots WHERE expires_at<=?)').run(Date.now());db.prepare('DELETE FROM privacy_export_snapshots WHERE expires_at<=?').run(Date.now());}
// Caller holds a transaction: iteration sees one immutable per-store snapshot, with bounded pages.
export function captureSnapshot(db,service,account,job,key,expiresAt){
 if(service==='profiles')expireOriginals(db);
 if(service==='relationships'){expireVoice(db);expireChatPhotos(db);expireDateSafety(db);}
 expireSnapshots(db);
 const existing=db.prepare('SELECT * FROM privacy_export_snapshots WHERE job=?').get(job);
 if(existing){if(existing.account!==account)throw new DomainError(403,'Snapshot owner mismatch');return JSON.parse(existing.summary);}
 const summary={service,account,job,snapshotAt:new Date().toISOString(),expiresAt,datasets:{},pages:0,bytes:0,records:0};
 let lines=[],size=0;
 function flush(){if(!lines.length)return;const raw=Buffer.from(lines.join('')),packed=gzipSync(raw),payload=seal(packed,key,pageAAD(job,service,summary.pages));
  const stored=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM privacy_export_pages').get().n;
  if(stored+payload.length>(service==='profiles'?128:64)*1024*1024)throw new DomainError(507,'Export temporary storage is busy. Try again after older files expire.');
  db.prepare('INSERT INTO privacy_export_pages VALUES(?,?,?,?,?,?,?)').run(job,account,summary.pages,payload,digest(raw),raw.length,lines.length);summary.pages++;lines=[];size=0;
 }
 for(const [dataset,sql] of Object.entries(exportQueries[service])){
  summary.datasets[dataset]=0;const args=Array.from({length:(sql.match(/\?/g)||[]).length},()=>account);
  for(const row of db.prepare(sql).iterate(...args)){
   const line=JSON.stringify({type:'record',service,dataset,data:decodeExportRow(service,dataset,row)})+'\n',n=Buffer.byteLength(line);
   if(n>128*1024||summary.bytes+n>exportStoreLimit(service))throw new DomainError(413,'This store exceeds the export safety limit. Contact support for a managed export.');
   if(size+n>65536||lines.length>=100)flush();lines.push(line);size+=n;summary.bytes+=n;summary.records++;summary.datasets[dataset]++;
  }
 }
 flush();db.prepare('INSERT INTO privacy_export_snapshots VALUES(?,?,?,?)').run(job,account,expiresAt,JSON.stringify(summary));return summary;
}
export function snapshotPage(db,job,index){const p=db.prepare('SELECT * FROM privacy_export_pages WHERE job=? AND page=?').get(job,index);return p?{index,hash:p.hash,bytes:p.bytes,records:p.records,payload:Buffer.from(p.payload).toString('base64')}:null;}
export function verifyExportPage(page,key,job,service){
 if(!page||!Number.isSafeInteger(page.index)||page.index<0||typeof page.payload!=='string'||page.payload.length>256*1024||!/^[a-f0-9]{64}$/.test(page.hash))throw Error('Invalid export page');
 const packed=open(Buffer.from(page.payload,'base64'),key,pageAAD(job,service,page.index)),raw=gunzipSync(packed,{maxOutputLength:128*1024});
 if(raw.length!==page.bytes||digest(raw)!==page.hash)throw Error('Export page integrity failed');
 const lines=raw.toString('utf8').trimEnd().split('\n');if(lines.length!==page.records||!raw.toString().endsWith('\n'))throw Error('Export page count mismatch');
 for(const line of lines){const r=JSON.parse(line);if(r.type!=='record'||r.service!==service||!datasetNames(service).includes(r.dataset)||!r.data||typeof r.data!=='object')throw Error('Export record mismatch');}
 return {packed,raw,lines:lines.map(line=>JSON.parse(line))};
}

import {mediaLimits,mediaHash,encryptMediaChunk,decryptMediaChunk} from './media-store.mjs';
import {DomainError} from './domain.mjs';
export const originalRetentionMs=90*86400000,originalStorageLimit=1024*1024*1024;
export function expireOriginals(db,now=Date.now()){
 db.prepare('DELETE FROM media_original_chunks WHERE asset_id IN (SELECT asset_id FROM media_originals WHERE delete_after<=?)').run(now);
 db.prepare('DELETE FROM media_originals WHERE delete_after<=?').run(now);
}
export function reclaimMediaSpace(db){
 // Deleted pages are immediately reusable; new databases can also shrink incrementally.
 if(db.prepare('PRAGMA auto_vacuum').get().auto_vacuum===2)db.exec('PRAGMA incremental_vacuum(256)');
 db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
}
export function deleteOriginal(db,id){db.prepare('DELETE FROM media_original_chunks WHERE asset_id=?').run(id);db.prepare('DELETE FROM media_originals WHERE asset_id=?').run(id);}
export function markOriginalShared(db,id,now=Date.now()){
 expireOriginals(db,now);
 // First sharing sets the deadline once; private/public toggles cannot extend it.
 db.prepare('UPDATE media_originals SET shared_at=?,delete_after=? WHERE asset_id=? AND shared_at IS NULL').run(new Date(now).toISOString(),now+originalRetentionMs,id);
}
export function originalCapacity(db,bytes){expireOriginals(db);const used=db.prepare('SELECT coalesce(sum(length(payload)),0) AS n FROM media_original_chunks').get().n;if(used+bytes+Math.ceil(bytes/mediaLimits.chunk)*28>originalStorageLimit)throw new DomainError(507,'Original-file storage is full. Try again after scheduled cleanup.');}
export function storeOriginal(db,{id,account,kind,raw}){
 originalCapacity(db,raw.length);const now=Date.now(),context='solace-original-v1';
 db.prepare('INSERT INTO media_originals VALUES(?,?,?,?,?,?,?,?,?)').run(id,account,kind,raw.length,mediaHash(raw),context,new Date(now).toISOString(),null,now+originalRetentionMs);
 for(let offset=0,part=0;offset<raw.length;offset+=mediaLimits.chunk,part++)db.prepare('INSERT INTO media_original_chunks VALUES(?,?,?,?)').run(id,account,part,encryptMediaChunk(raw.subarray(offset,offset+mediaLimits.chunk),id,account,part,context));
}
export function decodeOriginal(row){return{assetId:row.asset_id,part:row.part,encoding:'base64',content:decryptMediaChunk(row,row.context).toString('base64')};}

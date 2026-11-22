import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {DomainError} from './domain.mjs';
export const chatPhotoPolicy={notice:'chat-photo-review-2026-11-06',input:4194304,output:1048576,chunk:32768,ownerStorage:32*1024*1024,storage:256*1024*1024,retention:90*86400000};
export const chatPhotoHash=b=>createHash('sha256').update(b).digest('hex');
export function chatPhotoKey(){const value=process.env.CHAT_PHOTO_ENCRYPTION_KEY||'';if(!/^[a-fA-F0-9]{64}$/.test(value))throw new DomainError(503,'Private conversation photo storage is not configured');return Buffer.from(value,'hex');}
export function initChatPhotos(db){db.exec(`
 CREATE TABLE IF NOT EXISTS chat_photo_preferences(account TEXT NOT NULL,connection_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account,connection_id));
 CREATE TABLE IF NOT EXISTS chat_photos(id TEXT PRIMARY KEY,owner TEXT NOT NULL,connection_id TEXT NOT NULL,client_id TEXT NOT NULL,source_hash TEXT NOT NULL,input_mime TEXT NOT NULL,hash TEXT NOT NULL,bytes INTEGER NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,original_bytes INTEGER NOT NULL,original_delete_at INTEGER NOT NULL,shared_at TEXT,status TEXT NOT NULL DEFAULT 'pending_review',version INTEGER NOT NULL DEFAULT 0,consent_version TEXT NOT NULL,consent_at TEXT NOT NULL,created_at TEXT NOT NULL,expires_at INTEGER NOT NULL,message_id TEXT,reason TEXT NOT NULL DEFAULT '',UNIQUE(owner,client_id));
 CREATE INDEX IF NOT EXISTS chat_photo_owner ON chat_photos(owner,created_at);
 CREATE INDEX IF NOT EXISTS chat_photo_queue ON chat_photos(status,created_at);
 CREATE INDEX IF NOT EXISTS chat_photo_original_expiry ON chat_photos(original_delete_at);
 CREATE TABLE IF NOT EXISTS chat_photo_chunks(asset_id TEXT NOT NULL,account TEXT NOT NULL,variant TEXT NOT NULL CHECK(variant IN ('optimized','original')),part INTEGER NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(asset_id,variant,part));
 CREATE TABLE IF NOT EXISTS chat_photo_review_access(photo_id TEXT NOT NULL,owner TEXT NOT NULL,reviewer TEXT NOT NULL,version INTEGER NOT NULL,viewed_at INTEGER NOT NULL,PRIMARY KEY(photo_id,reviewer));`);}
const aad=(id,owner,variant,part)=>Buffer.from(`solace-chat-photo-v1|${id}|${owner}|${variant}|${part}`);
export function encryptChatPhoto(raw,id,owner,variant,part){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',chatPhotoKey(),iv);c.setAAD(aad(id,owner,variant,part));return Buffer.concat([iv,c.update(raw),c.final(),c.getAuthTag()]);}
export function decryptChatPhoto(row){const b=Buffer.from(row.payload),d=createDecipheriv('aes-256-gcm',chatPhotoKey(),b.subarray(0,12));d.setAAD(aad(row.asset_id,row.account,row.variant,row.part));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);}
export function chatPhotoView(row){return{id:row.id,status:row.status,version:row.version,width:row.width,height:row.height,bytes:row.bytes,createdAt:row.created_at,expiresAt:row.message_id?null:row.expires_at,reason:row.reason,messageId:row.message_id,originalDeleteAt:row.original_bytes?row.original_delete_at:null};}
export function chatPhotoMessage(row){return row?{id:row.id,width:row.width,height:row.height,available:row.status==='sent'}:null;}
export function expireChatPhotos(db,now=Date.now()){
 db.prepare("DELETE FROM chat_photo_chunks WHERE variant='original' AND asset_id IN (SELECT id FROM chat_photos WHERE original_delete_at<=?)").run(now);
 db.prepare('UPDATE chat_photos SET original_bytes=0 WHERE original_delete_at<=? AND original_bytes>0').run(now);
 db.prepare("DELETE FROM chat_photo_chunks WHERE asset_id IN (SELECT id FROM chat_photos WHERE status IN ('pending_review','approved','rejected') AND message_id IS NULL AND expires_at<=?)").run(now);
 db.prepare("UPDATE chat_photos SET status='expired',original_bytes=0,version=version+1 WHERE status IN ('pending_review','approved','rejected') AND message_id IS NULL AND expires_at<=?").run(now);
 db.prepare("DELETE FROM chat_photo_review_access WHERE viewed_at<? OR photo_id IN (SELECT id FROM chat_photos WHERE status IN ('withdrawn','expired'))").run(now-900000);
}

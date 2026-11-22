import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {DomainError} from './domain.mjs';
export const voicePolicy={notice:'voice-review-2026-11-06',seconds:30,input:2097152,output:256000,chunk:32768,ownerStorage:5*1024*1024,storage:64*1024*1024,expiry:7*86400000};
export const voiceHash=b=>createHash('sha256').update(b).digest('hex');
export function voiceKey(){const value=process.env.VOICE_ENCRYPTION_KEY||'';if(!/^[a-fA-F0-9]{64}$/.test(value))throw new DomainError(503,'Private voice storage is not configured');return Buffer.from(value,'hex');}
export function initVoice(db){db.exec(`
 CREATE TABLE IF NOT EXISTS voice_preferences(account TEXT NOT NULL,connection_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(account,connection_id));
 CREATE TABLE IF NOT EXISTS voice_notes(id TEXT PRIMARY KEY,owner TEXT NOT NULL,connection_id TEXT NOT NULL,client_id TEXT NOT NULL,source_hash TEXT NOT NULL,input_mime TEXT NOT NULL,hash TEXT NOT NULL,bytes INTEGER NOT NULL,duration REAL NOT NULL,status TEXT NOT NULL DEFAULT 'pending_review',version INTEGER NOT NULL DEFAULT 0,consent_version TEXT NOT NULL,consent_at TEXT NOT NULL,created_at TEXT NOT NULL,expires_at INTEGER NOT NULL,message_id TEXT,reason TEXT NOT NULL DEFAULT '',UNIQUE(owner,client_id));
 CREATE INDEX IF NOT EXISTS voice_owner ON voice_notes(owner,created_at);
 CREATE INDEX IF NOT EXISTS voice_queue ON voice_notes(status,created_at);
 `);
 db.exec(`CREATE TABLE IF NOT EXISTS voice_payloads(asset_id TEXT NOT NULL,account TEXT NOT NULL,part INTEGER NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(asset_id,part));
 CREATE TABLE IF NOT EXISTS voice_review_access(note_id TEXT NOT NULL,owner TEXT NOT NULL,reviewer TEXT NOT NULL,version INTEGER NOT NULL,viewed_at INTEGER NOT NULL,PRIMARY KEY(note_id,reviewer));`);
}
const aad=(id,owner,part)=>Buffer.from(`solace-voice-v1|${id}|${owner}|${part}`);
export function encryptVoice(raw,id,owner,part){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',voiceKey(),iv);c.setAAD(aad(id,owner,part));return Buffer.concat([iv,c.update(raw),c.final(),c.getAuthTag()]);}
export function decryptVoice(row){const b=Buffer.from(row.payload),d=createDecipheriv('aes-256-gcm',voiceKey(),b.subarray(0,12));d.setAAD(aad(row.asset_id,row.account,row.part));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);}
export function voiceView(row){return{id:row.id,status:row.status,version:row.version,duration:row.duration,bytes:row.bytes,createdAt:row.created_at,expiresAt:row.message_id?null:row.expires_at,reason:row.reason,messageId:row.message_id};}
export function voiceMessage(row){if(!row)return null;return{id:row.id,duration:row.duration,available:row.status==='sent'};}
export function expireVoice(db,now=Date.now()){
 db.prepare("DELETE FROM voice_payloads WHERE asset_id IN (SELECT id FROM voice_notes WHERE status IN ('pending_review','approved','rejected') AND message_id IS NULL AND expires_at<=?)").run(now);
 db.prepare("UPDATE voice_notes SET status='expired',version=version+1 WHERE status IN ('pending_review','approved','rejected') AND message_id IS NULL AND expires_at<=?").run(now);
 db.prepare('DELETE FROM voice_review_access WHERE viewed_at<? OR note_id IN (SELECT id FROM voice_notes WHERE status IN (\'withdrawn\',\'expired\'))').run(now-900000);
}

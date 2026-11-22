import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {DomainError} from './domain.mjs';
import policy from './media-policy.json' with {type:'json'};

export const mediaLimits={
 input:policy.photo.maxInputBytes,output:policy.photo.maxOutputBytes,pixels:policy.photo.maxPixels,
 photos:policy.photo.maxCount,minSharedPhotos:policy.photo.minSharedCount,storage:512*1024*1024,chunk:48*1024,
};
export const mediaReasons={nudity:'Nudity or sexual content',violence:'Violence or disturbing content',identity_concern:'Identity or authenticity concern',not_profile_photo:'Not suitable for a profile',personal_information:'Private or contact information',other:'Other content policy concern'};
export const mediaHash=b=>createHash('sha256').update(b).digest('hex');
export function mediaKey(){const value=process.env.MEDIA_ENCRYPTION_KEY;if(!value)throw new DomainError(503,'Private media storage is not configured');if(!/^[a-fA-F0-9]{64}$/.test(value))throw Error('MEDIA_ENCRYPTION_KEY must contain 64 hex characters');return Buffer.from(value,'hex');}
export function initProfileMedia(db){db.exec(`
 CREATE TABLE IF NOT EXISTS profile_media(id TEXT PRIMARY KEY,account TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending_review',published INTEGER NOT NULL DEFAULT 0,position INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 0,width INTEGER NOT NULL,height INTEGER NOT NULL,bytes INTEGER NOT NULL,hash TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,reviewed_at TEXT);
 CREATE INDEX IF NOT EXISTS media_owner ON profile_media(account,position);
 CREATE INDEX IF NOT EXISTS media_review_queue ON profile_media(status);
 CREATE TABLE IF NOT EXISTS profile_media_chunks(asset_id TEXT NOT NULL,account TEXT NOT NULL,part INTEGER NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(asset_id,part));
 CREATE TABLE IF NOT EXISTS profile_media_settings(account TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS media_upload_requests(account TEXT NOT NULL,client_id TEXT NOT NULL,source_hash TEXT NOT NULL,asset_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(account,client_id));
 CREATE INDEX IF NOT EXISTS media_upload_window ON media_upload_requests(account,created_at);
 CREATE TABLE IF NOT EXISTS media_review_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,asset_id TEXT NOT NULL,owner TEXT NOT NULL,reviewer TEXT NOT NULL,role TEXT NOT NULL,decision TEXT NOT NULL,reason TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS profile_video_jobs(id TEXT PRIMARY KEY,account TEXT NOT NULL,client_id TEXT NOT NULL,source_hash TEXT NOT NULL,input_mime TEXT NOT NULL,input_bytes INTEGER NOT NULL,status TEXT NOT NULL,phase TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,can_retry INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '',asset_id TEXT,created_at TEXT NOT NULL,expires_at INTEGER NOT NULL,completed_at TEXT,UNIQUE(account,client_id));
 CREATE INDEX IF NOT EXISTS video_jobs_ready ON profile_video_jobs(status,next_attempt,lease_until);
 CREATE TABLE IF NOT EXISTS profile_video_sources(asset_id TEXT NOT NULL,account TEXT NOT NULL,part INTEGER NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(asset_id,part));
 CREATE TABLE IF NOT EXISTS profile_video_worker_health(id INTEGER PRIMARY KEY CHECK(id=1),last_seen_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS profile_voice_uploads(
  account TEXT NOT NULL,client_id TEXT NOT NULL,source_hash TEXT NOT NULL,asset_id TEXT NOT NULL,
  consent_version TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(account,client_id));
 CREATE INDEX IF NOT EXISTS profile_voice_upload_age ON profile_voice_uploads(created_at);
 CREATE TABLE IF NOT EXISTS media_originals(asset_id TEXT PRIMARY KEY,account TEXT NOT NULL,kind TEXT NOT NULL,bytes INTEGER NOT NULL,hash TEXT NOT NULL,context TEXT NOT NULL,compressed_at TEXT NOT NULL,shared_at TEXT,delete_after INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS media_original_expiry ON media_originals(delete_after);
 CREATE TABLE IF NOT EXISTS media_original_chunks(asset_id TEXT NOT NULL,account TEXT NOT NULL,part INTEGER NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(asset_id,part));
 `);migrateVideoColumns(db);db.exec("CREATE UNIQUE INDEX IF NOT EXISTS profile_one_voice ON profile_media(account) WHERE kind='voice'");}
const aad=(id,account,part,context)=>Buffer.from(`${context}|${id}|${account}|${part}`);
export function encryptMediaChunk(raw,id,account,part,context='solace-photo-v1'){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',mediaKey(),iv);c.setAAD(aad(id,account,part,context));return Buffer.concat([iv,c.update(raw),c.final(),c.getAuthTag()]);}
export function decryptMediaChunk(row,context='solace-photo-v1'){const b=Buffer.from(row.payload),d=createDecipheriv('aes-256-gcm',mediaKey(),b.subarray(0,12));d.setAAD(aad(row.asset_id,row.account,row.part,context));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);}
export function mediaView(row){return{id:row.id,kind:row.kind||'photo',duration:row.duration||0,frameRate:row.frame_rate||0,status:row.status,published:Boolean(row.published),position:row.position,version:row.version,width:row.width,height:row.height,bytes:row.bytes,reason:row.reason,reasonLabel:mediaReasons[row.reason]||'',createdAt:row.created_at,reviewedAt:row.reviewed_at};}
export function migrateVideoColumns(db){const columns=db.prepare('PRAGMA table_info(profile_media)').all().map(c=>c.name);for(const [name,type]of[['kind',"TEXT NOT NULL DEFAULT 'photo'"],['duration','REAL NOT NULL DEFAULT 0'],['frame_rate','REAL NOT NULL DEFAULT 0']])if(!columns.includes(name))db.exec(`ALTER TABLE profile_media ADD COLUMN ${name} ${type}`);}
export function sharedPhotoCount(db,account){
 return db.prepare("SELECT count(*) AS count FROM profile_media WHERE account=? AND kind='photo' AND status='approved' AND published=1").get(account).count;
}
export function publicMedia(db,account){
 const photos=db.prepare("SELECT id,width,height FROM profile_media WHERE account=? AND kind='photo' AND status='approved' AND published=1 ORDER BY position,id LIMIT ?").all(account,mediaLimits.photos);
 return photos.length>=mediaLimits.minSharedPhotos?photos:[];
}
export function publicVideo(db,account){return db.prepare("SELECT id,width,height,duration,frame_rate AS frameRate FROM profile_media WHERE account=? AND kind='video' AND status='approved' AND published=1 LIMIT 1").get(account)||null;}

export function publicVoice(db,account){return db.prepare("SELECT id,duration FROM profile_media WHERE account=? AND kind='voice' AND status='approved' AND published=1 LIMIT 1").get(account)||null;}

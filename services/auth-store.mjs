import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {initModeration,accountRestriction} from './moderation-store.mjs';
import {initIdentity,liveIdentity} from './identity-store.mjs';
export const digest=value=>createHash('sha256').update(value).digest('hex');
export const memberSessionSeconds=60*60;
export function initAuth(db){
 initModeration(db);
 initIdentity(db);
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,salt TEXT NOT NULL,gender TEXT NOT NULL,age INTEGER NOT NULL CHECK(age>=18),verified INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,token_hash TEXT UNIQUE NOT NULL,account TEXT NOT NULL,label TEXT NOT NULL,created_at TEXT NOT NULL,expires_at INTEGER NOT NULL,revoked_at TEXT);
 CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account,expires_at);
 CREATE TABLE IF NOT EXISTS trusted_devices(
   id TEXT PRIMARY KEY,account TEXT NOT NULL,token_hash TEXT UNIQUE NOT NULL,label TEXT NOT NULL,
   credential_version INTEGER NOT NULL,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,expires_at INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS trusted_devices_account ON trusted_devices(account,credential_version,expires_at);
 CREATE INDEX IF NOT EXISTS trusted_devices_expiry ON trusted_devices(expires_at);
 CREATE TABLE IF NOT EXISTS auth_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,event TEXT NOT NULL,reference TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS auth_audit_account ON auth_audit(account,id);`);
 if(!db.prepare('PRAGMA table_info(accounts)').all().some(c=>c.name==='referral_code'))db.exec('ALTER TABLE accounts ADD COLUMN referral_code TEXT');
 if(!db.prepare('PRAGMA table_info(accounts)').all().some(c=>c.name==='referral_delivered'))db.exec('ALTER TABLE accounts ADD COLUMN referral_delivered INTEGER NOT NULL DEFAULT 0');
 if(!db.prepare('PRAGMA table_info(accounts)').all().some(c=>c.name==='auth_version'))db.exec('ALTER TABLE accounts ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0');
 if(!db.prepare('PRAGMA table_info(accounts)').all().some(c=>c.name==='email_verified'))db.exec('ALTER TABLE accounts ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
 if(!db.prepare('PRAGMA table_info(accounts)').all().some(c=>c.name==='email_verification_source'))db.exec("ALTER TABLE accounts ADD COLUMN email_verification_source TEXT NOT NULL DEFAULT ''");
 if(!db.prepare('PRAGMA table_info(accounts)').all().some(c=>c.name==='deletion_requested_at'))db.exec('ALTER TABLE accounts ADD COLUMN deletion_requested_at TEXT');
 if(!db.prepare('PRAGMA table_info(sessions)').all().some(c=>c.name==='mfa_method'))db.exec("ALTER TABLE sessions ADD COLUMN mfa_method TEXT NOT NULL DEFAULT ''");
 if(!db.prepare('PRAGMA table_info(sessions)').all().some(c=>c.name==='access_kind'))db.exec("ALTER TABLE sessions ADD COLUMN access_kind TEXT NOT NULL DEFAULT 'member'");
 if(!db.prepare('PRAGMA table_info(sessions)').all().some(c=>c.name==='device_id'))db.exec('ALTER TABLE sessions ADD COLUMN device_id TEXT');
 db.exec(`CREATE INDEX IF NOT EXISTS auth_referral_pending ON accounts(referral_delivered,referral_code) WHERE referral_code IS NOT NULL AND deletion_requested_at IS NULL;
 CREATE INDEX IF NOT EXISTS sessions_device ON sessions(account,device_id,expires_at);
 CREATE TABLE IF NOT EXISTS mfa_factors(account TEXT PRIMARY KEY,secret TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,last_step INTEGER NOT NULL DEFAULT -1,pending_session TEXT,expires_at INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mfa_recovery(account TEXT NOT NULL,code_hash TEXT NOT NULL,used_at TEXT,PRIMARY KEY(account,code_hash));
 CREATE TABLE IF NOT EXISTS mfa_challenges(token_hash TEXT PRIMARY KEY,account TEXT NOT NULL,label TEXT NOT NULL,auth_version INTEGER NOT NULL,expires_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,used_at TEXT);
 CREATE TABLE IF NOT EXISTS mfa_failures(account TEXT PRIMARY KEY,window_at INTEGER NOT NULL,failures INTEGER NOT NULL);`);
}
export function authAudit(db,account,event,reference){db.prepare('INSERT INTO auth_audit(account,event,reference,created_at) VALUES(?,?,?,?)').run(account,event,reference,new Date().toISOString());}
export function createSession(db,account,label='Web session',mfaMethod='',accessKind='member'){
 const lifetime=accessKind==='member'?memberSessionSeconds:600;
 const id=randomUUID(),sid=randomBytes(32).toString('base64url'),exp=Math.floor(Date.now()/1000)+lifetime;
 db.prepare('INSERT INTO sessions(id,token_hash,account,label,created_at,expires_at,mfa_method,access_kind) VALUES(?,?,?,?,?,?,?,?)').run(id,digest(sid),account,label,new Date().toISOString(),exp,mfaMethod,accessKind);authAudit(db,account,'session.created',id);return{sid,exp,id};
}
export function activeSession(db,claims,{allowPrivacy=false}={}){
 if(claims.scope||typeof claims.sid!=='string'||claims.sid.length!==43)throw new DomainError(401,'Invalid account session');
 const row=db.prepare('SELECT s.*,a.gender,a.verified,a.referral_code,a.deletion_requested_at,COALESCE(m.enabled,0) AS mfa_enabled FROM sessions s JOIN accounts a ON a.id=s.account LEFT JOIN mfa_factors m ON m.account=a.id WHERE s.token_hash=? AND s.account=?').get(digest(claims.sid),claims.sub);
 if(!row||row.revoked_at||row.deletion_requested_at||row.access_kind==='privacy'&&!allowPrivacy||accountRestriction(db,claims.sub)&&!(allowPrivacy&&row.access_kind==='privacy')||row.expires_at<=Math.floor(Date.now()/1000)||claims.exp>row.expires_at)throw new DomainError(401,'Session expired or revoked. Account decisions & appeals remains available from sign-in.');
 return{...row,verified:Number(liveIdentity(db,row.account,row.verified))};
}

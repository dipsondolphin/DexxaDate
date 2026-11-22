import {DomainError} from './domain.mjs';

export function initModeration(db){
 db.exec(`CREATE TABLE IF NOT EXISTS moderation_cases(
 id TEXT PRIMARY KEY,account TEXT NOT NULL,report_id TEXT NOT NULL,action TEXT NOT NULL,
 reason_code TEXT NOT NULL,member_reason TEXT NOT NULL,staff_note TEXT NOT NULL,
 created_by TEXT NOT NULL,created_role TEXT NOT NULL,created_at TEXT NOT NULL,
 until_at INTEGER,status TEXT NOT NULL DEFAULT 'active',version INTEGER NOT NULL DEFAULT 0,
 resolved_by TEXT NOT NULL DEFAULT '',resolved_at TEXT,resolution TEXT NOT NULL DEFAULT '',
 client_id TEXT NOT NULL,request_hash TEXT NOT NULL,UNIQUE(created_by,client_id));
 CREATE INDEX IF NOT EXISTS moderation_account ON moderation_cases(account,created_at);
 CREATE TABLE IF NOT EXISTS moderation_appeals(id TEXT PRIMARY KEY,case_id TEXT UNIQUE NOT NULL,
 account TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',version INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,reviewed_by TEXT NOT NULL DEFAULT '',reviewed_at TEXT,
 response TEXT NOT NULL DEFAULT '',staff_note TEXT NOT NULL DEFAULT '');
 CREATE TABLE IF NOT EXISTS moderation_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,
 account TEXT NOT NULL,case_id TEXT NOT NULL,actor TEXT NOT NULL,event TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS moderation_access(token_hash TEXT PRIMARY KEY,account TEXT NOT NULL,
 auth_version INTEGER NOT NULL,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS moderation_access_limits(key TEXT PRIMARY KEY,window_at INTEGER NOT NULL,attempts INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS moderation_notices(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,
 case_id TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL,read_at TEXT);`);
}
export function accountRestriction(db,account){
 return db.prepare("SELECT id,action,until_at FROM moderation_cases WHERE account=? AND status='active' AND action IN ('suspend','ban') AND (until_at IS NULL OR until_at>?) ORDER BY rowid DESC LIMIT 1").get(account,Date.now());
}
export function assertUnrestricted(db,account){
 if(accountRestriction(db,account))throw new DomainError(403,'Account access is restricted. Open Account decisions & appeals on the sign-in screen to read the decision or request a review.');
}

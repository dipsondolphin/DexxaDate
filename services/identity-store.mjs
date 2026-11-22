export const identityNoticeVersion='identity-consent-2026-11-06';
export function initIdentity(db){
 db.exec(`CREATE TABLE IF NOT EXISTS identity_attempts(
 id TEXT PRIMARY KEY,account TEXT NOT NULL,client_id TEXT NOT NULL,request_hash TEXT NOT NULL,
 mode TEXT NOT NULL,country TEXT NOT NULL,consent_version TEXT NOT NULL,consent_at TEXT NOT NULL,credential_version INTEGER NOT NULL DEFAULT 0,
 provider_session_id TEXT UNIQUE,status TEXT NOT NULL DEFAULT 'creating',reason_code TEXT NOT NULL DEFAULT '',
 version INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,expires_at INTEGER NOT NULL,
 next_check INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,
 failures INTEGER NOT NULL DEFAULT 0,redaction_state TEXT NOT NULL DEFAULT 'none',UNIQUE(account,client_id));
 CREATE INDEX IF NOT EXISTS identity_pending ON identity_attempts(next_check,lease_until);
 CREATE INDEX IF NOT EXISTS identity_account ON identity_attempts(account,created_at);
 CREATE TABLE IF NOT EXISTS identity_attestations(account TEXT PRIMARY KEY,attempt_id TEXT NOT NULL,
 provider TEXT NOT NULL,livemode INTEGER NOT NULL,adult INTEGER NOT NULL,document_fingerprint TEXT UNIQUE NOT NULL,
 verified_at TEXT NOT NULL,valid_until INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS identity_events(id TEXT PRIMARY KEY,body_hash TEXT NOT NULL,attempt_id TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS identity_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,attempt_id TEXT NOT NULL,
 actor TEXT NOT NULL,event TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS identity_notices(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,attempt_id TEXT NOT NULL,
 title TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS identity_worker_health(id INTEGER PRIMARY KEY CHECK(id=1),last_seen_at TEXT NOT NULL);`);
}
export function liveIdentity(db,account,verified=true){
 if(!verified)return false;
 return Boolean(db.prepare("SELECT 1 FROM identity_attestations WHERE account=? AND provider='stripe' AND livemode=1 AND adult=1 AND valid_until>?").get(account,Date.now()));
}

export function initBilling(db){
 db.exec(`CREATE TABLE IF NOT EXISTS billing_orders(id TEXT PRIMARY KEY,account TEXT NOT NULL,owner_hash TEXT NOT NULL,quote_id TEXT NOT NULL,
 client_id TEXT NOT NULL,request_hash TEXT NOT NULL,provider TEXT NOT NULL,mode TEXT NOT NULL,billing_mode TEXT NOT NULL,
 plan TEXT NOT NULL,cycle TEXT NOT NULL,amount INTEGER NOT NULL,currency TEXT NOT NULL DEFAULT 'USD',
 consent_version TEXT NOT NULL,consent_at TEXT NOT NULL,credential_version INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'preparing',launch_envelope BLOB,provider_checkout TEXT NOT NULL DEFAULT '',provider_customer TEXT NOT NULL DEFAULT '',
 provider_payment TEXT NOT NULL DEFAULT '',subscription_ref TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 0,
 risk_state TEXT NOT NULL DEFAULT '',cleanup_state TEXT NOT NULL DEFAULT 'none',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,expires_at INTEGER NOT NULL,UNIQUE(account,client_id));
 CREATE UNIQUE INDEX IF NOT EXISTS billing_checkout_ref ON billing_orders(provider,provider_checkout) WHERE provider_checkout<>'';
 CREATE INDEX IF NOT EXISTS billing_orders_mode ON billing_orders(mode);
 CREATE INDEX IF NOT EXISTS billing_orders_review ON billing_orders(mode) WHERE risk_state<>'' OR status='needs_review';
 CREATE INDEX IF NOT EXISTS billing_orders_quote ON billing_orders(account,quote_id) WHERE quote_id<>'';
 CREATE TABLE IF NOT EXISTS billing_subscriptions(id TEXT PRIMARY KEY,account TEXT NOT NULL,order_id TEXT NOT NULL,
 provider TEXT NOT NULL,mode TEXT NOT NULL,provider_ref TEXT NOT NULL,customer_ref TEXT NOT NULL,status TEXT NOT NULL,
 cancel_at_end INTEGER NOT NULL DEFAULT 0,cancel_requested INTEGER NOT NULL DEFAULT 0,cancel_immediate INTEGER NOT NULL DEFAULT 0,
 period_end INTEGER NOT NULL DEFAULT 0,next_check INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 UNIQUE(provider,provider_ref));
 CREATE TABLE IF NOT EXISTS billing_periods(id TEXT PRIMARY KEY,account TEXT NOT NULL,order_id TEXT NOT NULL,provider TEXT NOT NULL,
 mode TEXT NOT NULL,provider_ref TEXT NOT NULL,plan TEXT NOT NULL,amount INTEGER NOT NULL,currency TEXT NOT NULL,
 starts_at INTEGER NOT NULL,ends_at INTEGER NOT NULL,status TEXT NOT NULL,paid_at TEXT NOT NULL,
 UNIQUE(provider,provider_ref));
 CREATE INDEX IF NOT EXISTS billing_periods_date ON billing_periods(mode,paid_at,id);
 CREATE INDEX IF NOT EXISTS billing_periods_order ON billing_periods(order_id,paid_at,id);
 CREATE INDEX IF NOT EXISTS billing_periods_account ON billing_periods(account,starts_at,ends_at);
 CREATE TABLE IF NOT EXISTS billing_jobs(id TEXT PRIMARY KEY,account TEXT NOT NULL,order_id TEXT NOT NULL,provider TEXT NOT NULL,
 kind TEXT NOT NULL,reference TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',attempts INTEGER NOT NULL DEFAULT 0,
 next_attempt INTEGER NOT NULL DEFAULT 0,lease TEXT,lease_until INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(provider,kind,reference));
 CREATE INDEX IF NOT EXISTS billing_jobs_ready ON billing_jobs(status,next_attempt,lease_until);
 CREATE TABLE IF NOT EXISTS billing_events(provider TEXT NOT NULL,event_key TEXT NOT NULL,body_hash TEXT NOT NULL,
 order_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(provider,event_key));
 CREATE TABLE IF NOT EXISTS billing_risk_signals(provider TEXT NOT NULL,mode TEXT NOT NULL,event_key TEXT NOT NULL,reference_type TEXT NOT NULL,reference TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(provider,mode,event_key,reference_type,reference));
 CREATE INDEX IF NOT EXISTS billing_risk_reference ON billing_risk_signals(provider,mode,reference_type,reference);
 CREATE TABLE IF NOT EXISTS billing_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,order_id TEXT NOT NULL,
 actor TEXT NOT NULL,event TEXT NOT NULL,note TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS billing_audit_order ON billing_audit(order_id,id);
 CREATE TABLE IF NOT EXISTS billing_notices(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,title TEXT NOT NULL,
 body TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS billing_worker_health(id INTEGER PRIMARY KEY CHECK(id=1),last_seen_at TEXT NOT NULL);`);
}

import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';
import {DomainError} from './domain.mjs';

export const day = 86400000;
export const dateSafetyNotice = 'date-safety-2026-11-07';

export function initDateSafety(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trusted_contact_codes(
      digest TEXT PRIMARY KEY, account TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, consent_version TEXT NOT NULL, consumed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS trusted_codes_account ON trusted_contact_codes(account, created_at);
    CREATE INDEX IF NOT EXISTS trusted_codes_age ON trusted_contact_codes(created_at);
    CREATE TABLE IF NOT EXISTS trusted_date_contacts(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, recipient TEXT NOT NULL, label BLOB NOT NULL,
      consent_version TEXT NOT NULL, created_at INTEGER NOT NULL,
      UNIQUE(owner, recipient), CHECK(owner<>recipient)
    );
    CREATE INDEX IF NOT EXISTS trusted_date_contact_recipient ON trusted_date_contacts(recipient);
    CREATE TABLE IF NOT EXISTS date_safety_plans(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, contact_id TEXT, payload BLOB,
      starts_at INTEGER, due_at INTEGER, expires_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting', created_at INTEGER NOT NULL, ended_at INTEGER,
      consent_version TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS date_safety_owner ON date_safety_plans(owner, created_at);
    CREATE INDEX IF NOT EXISTS date_safety_contact ON date_safety_plans(contact_id);
    CREATE INDEX IF NOT EXISTS date_safety_due ON date_safety_plans(status, due_at);
    CREATE INDEX IF NOT EXISTS date_safety_expiry ON date_safety_plans(expires_at);
    CREATE INDEX IF NOT EXISTS date_safety_end ON date_safety_plans(ended_at);
    CREATE INDEX IF NOT EXISTS date_safety_notices ON notifications(kind, reference) WHERE kind='date_safety';
  `);
}

function key() {
  const secret = process.env.CHAT_PHOTO_ENCRYPTION_KEY;
  if (!/^[a-f0-9]{64}$/i.test(secret ?? '')) {
    throw new DomainError(503, 'Private date planning storage is unavailable');
  }
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'hex'), 'solace-relationships', 'date-safety-v1', 32));
}

export function sealDateDetails(id, owner, purpose, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([id, owner, purpose])));
  return Buffer.concat([iv, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
}

export function openDateDetails(id, owner, purpose, payload) {
  const bytes = Buffer.from(payload);
  const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(JSON.stringify([id, owner, purpose])));
  cipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString());
}

export function removeDateContact(db, contact) {
  db.prepare(`DELETE FROM notifications WHERE account=? AND kind='date_safety' AND
    (reference=? OR reference IN (SELECT id FROM date_safety_plans WHERE contact_id=?))`)
    .run(contact.recipient, contact.id, contact.id);
  db.prepare('UPDATE date_safety_plans SET contact_id=NULL WHERE contact_id=?').run(contact.id);
  db.prepare('DELETE FROM trusted_date_contacts WHERE id=?').run(contact.id);
}

export function expireDateSafety(db, now = Date.now()) {
  db.prepare(`DELETE FROM notifications WHERE kind='date_safety' AND reference IN
    (SELECT id FROM date_safety_plans WHERE expires_at<=? OR ended_at<=?)`).run(now, now - 30 * day);
  db.prepare(`UPDATE date_safety_plans SET status='expired', payload=NULL, contact_id=NULL,
    starts_at=NULL, due_at=NULL, ended_at=expires_at
    WHERE expires_at<=? AND status IN ('waiting','missed')`).run(now);
  db.prepare('DELETE FROM date_safety_plans WHERE ended_at<=?').run(now - 30 * day);
  db.prepare('DELETE FROM trusted_contact_codes WHERE created_at<=?').run(now - 3600000);
}

export function eraseDateSafety(db, account) {
  db.prepare(`DELETE FROM notifications WHERE kind='date_safety' AND reference IN
    (SELECT id FROM date_safety_plans WHERE owner=?)`).run(account);
  db.prepare('DELETE FROM date_safety_plans WHERE owner=?').run(account);
  for (const contact of db.prepare('SELECT * FROM trusted_date_contacts WHERE owner=? OR recipient=?').all(account, account)) {
    removeDateContact(db, contact);
  }
  db.prepare('DELETE FROM trusted_contact_codes WHERE account=?').run(account);
}

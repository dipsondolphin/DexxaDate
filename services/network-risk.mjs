import {randomUUID} from 'node:crypto';
import {areaSize} from '../shared/location-grid.mjs';
import {digest, authAudit} from './auth-store.mjs';
import {fraudReview} from './fraud-review.mjs';
import {verify} from './runtime.mjs';

const riskFlags = new Set(['vpn', 'proxy', 'tor']);
const finiteBetween = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const radians = value => value * Math.PI / 180;

function distanceFromArea(area, estimate) {
  const latitude = radians((area.latCell + 0.5) * areaSize - 90);
  const longitude = radians((area.lonCell + 0.5) * areaSize - 180);
  const networkLatitude = radians(estimate.latitude);
  const networkLongitude = radians(estimate.longitude);
  const halfDistance = Math.sin((latitude - networkLatitude) / 2) ** 2 +
    Math.cos(latitude) * Math.cos(networkLatitude) * Math.sin((longitude - networkLongitude) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, halfDistance)));
}

export function networkSignals(req, claims, body) {
  const token = req.headers['x-solace-network-observation'];
  if (!token || body.networkReview !== true || body.noticeVersion !== 'location-area-v2') return [];
  let observation;
  try { observation = verify(token); } catch { return []; }
  const now = Math.floor(Date.now() / 1000);
  if (observation.scope !== 'network-observation' || observation.sub !== claims.sub ||
      observation.sessionDigest !== digest(claims.sid) || observation.bodyDigest !== digest(JSON.stringify(body)) ||
      !Number.isInteger(observation.exp) || observation.exp > now + 15) return [];
  const context = observation.network;
  if (!Array.isArray(context?.flags) || context.flags.length > riskFlags.size ||
      context.flags.some(flag => !riskFlags.has(flag))) return [];
  const signals = [...new Set(context.flags)].map(flag => 'network-' + flag);
  const estimate = context.estimate;
  // A flagged exit network cannot independently corroborate the device's location.
  if (!signals.length && estimate && finiteBetween(estimate.latitude, -90, 90) &&
      finiteBetween(estimate.longitude, -180, 180) && finiteBetween(estimate.radiusKm, 0, 500) &&
      distanceFromArea(body, estimate) > estimate.radiusKm + 40 + 500) {
    signals.push('location-mismatch');
  }
  return signals;
}

export function networkRiskStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS network_risk_signals(
      id TEXT PRIMARY KEY, account TEXT NOT NULL, signal TEXT NOT NULL,
      source_version INTEGER NOT NULL, observed_at TEXT NOT NULL,
      UNIQUE(account, signal)
    );
    CREATE TABLE IF NOT EXISTS network_risk_audit(
      id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, reference TEXT NOT NULL,
      actor TEXT NOT NULL, event TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS network_risk_audit_reference ON network_risk_audit(reference,id);
    CREATE INDEX IF NOT EXISTS network_risk_audit_account ON network_risk_audit(account);
    CREATE INDEX IF NOT EXISTS network_risk_audit_actor ON network_risk_audit(actor);
  `);
  const remove = db.prepare('DELETE FROM network_risk_signals WHERE account=?');
  const add = db.prepare('INSERT INTO network_risk_signals VALUES(?,?,?,?,?)');
  return {
    replace(account, revision, signals) {
      remove.run(account);
      const now = new Date().toISOString();
      for (const signal of signals) add.run(randomUUID(), account, signal, revision, now);
    },
    initCleanup() {
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS network_risk_on_area_expiry AFTER UPDATE OF area ON location_privacy
        WHEN NEW.area IS NULL BEGIN
          DELETE FROM network_risk_signals WHERE account=NEW.account;
        END;
        CREATE TRIGGER IF NOT EXISTS network_risk_remove_review AFTER DELETE ON network_risk_signals
        BEGIN
          DELETE FROM fraud_reviews WHERE reference=OLD.id AND subject=OLD.account;
          DELETE FROM network_risk_audit WHERE reference=OLD.id AND account=OLD.account;
        END;
        DELETE FROM network_risk_signals WHERE NOT EXISTS (
          SELECT 1 FROM location_privacy p WHERE p.account=network_risk_signals.account
            AND p.version=network_risk_signals.source_version AND p.expires_at>unixepoch('subsec')*1000
        );
      `);
    },
  };
}

export function networkRiskReview(db, {tx, authorize}) {
  const record = db.prepare('INSERT INTO network_risk_audit(account,reference,actor,event,note,created_at) VALUES(?,?,?,?,?,?)');
  return fraudReview(db, {
    source: 'network', transaction: tx, authorize,
    audit(claims, role, event, row, note) {
      if (!row) return authAudit(db, claims.sub, 'network_review.queue_viewed', 'network-risk');
      record.run(row.subject, row.reference, claims.sub, event, note, new Date().toISOString());
    },
  });
}

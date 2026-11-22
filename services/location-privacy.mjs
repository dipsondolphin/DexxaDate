import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';
import {latitudeCells, longitudeCells} from '../shared/location-grid.mjs';
import {activeSession, authAudit} from './auth-store.mjs';
import {DomainError} from './domain.mjs';
import {json} from './runtime.mjs';
import {networkSignals} from './network-risk.mjs';

const noticeVersion = 'location-area-v2';
const lifetime = 24 * 60 * 60 * 1000;
const validCell = (value, count) => Number.isInteger(value) && value >= 0 && value < count;

function areaKey() {
  const key = process.env.MFA_ENCRYPTION_KEY;
  if (!/^[a-f0-9]{64}$/i.test(key ?? '')) {
    throw new DomainError(503, 'Private location storage is unavailable.');
  }
  return Buffer.from(hkdfSync('sha256', Buffer.from(key, 'hex'), 'solace-auth', 'location-storage-v1', 32));
}

function sealArea(account, version, expiresAt, area) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', areaKey(), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([account, version, expiresAt])));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(area), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

function openArea(account, row) {
  const bytes = Buffer.from(row.area);
  const cipher = createDecipheriv('aes-256-gcm', areaKey(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(JSON.stringify([account, row.version, row.expires_at])));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8'));
}

export function locationPrivacy(db, {tx, networkRisk}) {
  db.exec(`CREATE TABLE IF NOT EXISTS location_privacy (
    account TEXT PRIMARY KEY,
    version INTEGER NOT NULL CHECK(version > 0),
    area BLOB,
    expires_at INTEGER,
    CHECK((area IS NULL) = (expires_at IS NULL))
  );
  CREATE INDEX IF NOT EXISTS location_privacy_expiry
    ON location_privacy(expires_at) WHERE expires_at IS NOT NULL;`);

  const prune = db.prepare('UPDATE location_privacy SET area=NULL, expires_at=NULL WHERE expires_at<=?');
  const read = db.prepare('SELECT version, area, expires_at FROM location_privacy WHERE account=?');
  const write = db.prepare(`INSERT INTO location_privacy(account,version,area,expires_at) VALUES(?,?,?,?)
    ON CONFLICT(account) DO UPDATE SET version=excluded.version,area=excluded.area,expires_at=excluded.expires_at`);
  prune.run(Date.now());
  setInterval(() => {
    try { prune.run(Date.now()); } catch { console.error('location_privacy_cleanup_unavailable'); }
  }, 10 * 60 * 1000).unref();

  function view(account, row, canSave) {
    const result = {version: row?.version ?? 0, noticeVersion, canSave, area: null};
    if (!row?.area || row.expires_at <= Date.now()) return result;
    try {
      return {...result, area: {...openArea(account, row), expiresAt: row.expires_at}};
    } catch {
      return {...result, areaUnavailable: true};
    }
  }

  return async (req, claims, current) => {
    const account = claims.sub;
    const canSave = current.access_kind === 'member';
    if (req.method === 'GET') return view(account, read.get(account), canSave);
    if (req.method === 'DELETE') {
      return tx(() => {
        activeSession(db, claims, {allowPrivacy: true});
        const row = read.get(account);
        // Keep the new revision so a pending save from another tab cannot restore a removed area.
        const version = (row?.version ?? 0) + 1;
        write.run(account, version, null, null);
        if (row?.area && row.expires_at > Date.now()) authAudit(db, account, 'location.area_removed', noticeVersion);
        return {version, noticeVersion, canSave, area: null};
      });
    }
    if (req.method !== 'PUT') throw new DomainError(405, 'Method not allowed');
    if (!canSave) throw new DomainError(403, 'Saving a location requires an active member session.');
    const body = await json(req);
    const {version, consent, latCell, lonCell} = body;
    const hasNetworkReview = Object.hasOwn(body, 'networkReview');
    if (Object.keys(body).length !== (hasNetworkReview ? 6 : 5) ||
        hasNetworkReview && typeof body.networkReview !== 'boolean' ||
        consent !== true || typeof body.noticeVersion !== 'string' ||
        !Number.isSafeInteger(version) || version < 0 ||
        !validCell(latCell, latitudeCells) || !validCell(lonCell, longitudeCells)) {
      throw new DomainError(400, 'A location preview and explicit permission are required.');
    }
    if (body.noticeVersion !== noticeVersion && !(body.noticeVersion === 'location-area-v1' && !hasNetworkReview)) {
      throw new DomainError(409, 'The location notice changed. Review it again.');
    }
    return tx(() => {
      activeSession(db, claims);
      if (version !== (read.get(account)?.version ?? 0)) {
        throw new DomainError(409, 'Your saved location changed. Review it again.');
      }
      const expiresAt = Date.now() + lifetime;
      const area = {latCell, lonCell};
      write.run(account, version + 1, sealArea(account, version + 1, expiresAt, area), expiresAt);
      networkRisk.replace(account, version + 1, networkSignals(req, claims, body));
      authAudit(db, account, 'location.area_saved', body.noticeVersion);
      if (body.networkReview === true) authAudit(db, account, 'location.network_review_allowed', body.noticeVersion);
      return {version: version + 1, noticeVersion, canSave, area: {...area, expiresAt}};
    });
  };
}

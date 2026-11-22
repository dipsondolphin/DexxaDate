import {randomBytes, randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {activeSession, authAudit, digest} from './auth-store.mjs';
import {deviceCookieValue, deviceSetCookie} from './device-cookie.mjs';
import {DomainError} from './domain.mjs';
import {json, streamResult} from './runtime.mjs';

const trustSeconds = 30 * 86400;
const now = () => Math.floor(Date.now() / 1000);
const timestamp = () => new Date().toISOString();

function cookieResponse(body, token, maxAge) {
  return streamResult(Readable.from([JSON.stringify(body)]), {'Set-Cookie': deviceSetCookie(token, maxAge)});
}

export function trustedDevices(db, {tx, matches, password, mfa}) {
  const byToken = db.prepare(`SELECT id, label FROM trusted_devices
    WHERE account=? AND credential_version=? AND token_hash=? AND expires_at>?`);
  const hasTrust = db.prepare(`SELECT 1 FROM trusted_devices
    WHERE account=? AND credential_version=? AND expires_at>? LIMIT 1`);
  const prune = db.prepare('DELETE FROM trusted_devices WHERE expires_at<=?');
  prune.run(now());
  const cleanup = setInterval(() => {
    try { prune.run(now()); } catch { console.error('trusted_device_cleanup_unavailable'); }
  }, 3600000);
  cleanup.unref();

  function browser(req, account, credentialVersion) {
    const token = deviceCookieValue(req.headers.cookie);
    return token ? byToken.get(account, credentialVersion, digest(token), now()) : undefined;
  }

  function list(req, claims, session) {
    const version = db.prepare('SELECT auth_version FROM accounts WHERE id=?').get(claims.sub).auth_version;
    const present = browser(req, claims.sub, version);
    const items = db.prepare(`SELECT d.id,d.label,d.created_at,d.last_seen_at,d.expires_at,
        (SELECT count(*) FROM sessions s WHERE s.account=d.account AND s.device_id=d.id
         AND s.revoked_at IS NULL AND s.expires_at>?) AS active_sessions
      FROM trusted_devices d WHERE d.account=? AND d.credential_version=? AND d.expires_at>?
      ORDER BY d.last_seen_at DESC LIMIT 10`).all(now(), claims.sub, version, now());
    return {
      items: items.map(row => ({...row, current: row.id === session.device_id, present: row.id === present?.id})),
      canRemember: Boolean(session.mfa_enabled && session.mfa_method === 'totp'),
      rememberedHere: Boolean(present && present.id === session.device_id),
    };
  }

  async function remember(req, claims) {
    const body = await json(req);
    const session = activeSession(db, claims);
    if (!session.mfa_enabled || session.mfa_method !== 'totp') {
      throw new DomainError(403, 'Sign in with an authenticator to remember this browser');
    }
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    if (!label || label.length > 48 || /[\u0000-\u001f\u007f]/.test(label) || body.consent !== true) {
      throw new DomainError(400, 'Enter a browser name and confirm you want to remember it');
    }
    password(body.password);
    const prior = db.prepare('SELECT id,password,salt FROM accounts WHERE id=?').get(claims.sub);
    if (!await matches(body.password, prior)) throw new DomainError(403, 'Current password is incorrect');

    const result = tx(() => {
      const current = activeSession(db, claims);
      if (!current.mfa_enabled || current.mfa_method !== 'totp') throw new DomainError(403, 'An authenticator session is required');
      const user = db.prepare('SELECT password,auth_version FROM accounts WHERE id=?').get(claims.sub);
      if (user.password !== prior.password) throw new DomainError(409, 'Credentials changed. Sign in again');
      const at = now();
      const existing = browser(req, claims.sub, user.auth_version);
      if (existing?.id === current.device_id) throw new DomainError(409, 'This browser is already remembered');
      prune.run(at);
      db.prepare('DELETE FROM trusted_devices WHERE account=? AND credential_version<>?').run(claims.sub, user.auth_version);
      const currentDevice = db.prepare('SELECT id FROM trusted_devices WHERE id=? AND account=? AND credential_version=?')
        .get(current.device_id, claims.sub, user.auth_version);
      const retained = existing ?? currentDevice;
      if (!retained && db.prepare('SELECT count(*) AS n FROM trusted_devices WHERE account=?').get(claims.sub).n >= 10) {
        throw new DomainError(409, 'Forget a browser before adding another');
      }
      const proof = mfa.confirmDeviceEnrollment(claims.sub, body.code);
      if (proof.denied) return proof;
      const id = retained?.id ?? randomUUID();
      const token = randomBytes(32).toString('base64url');
      const expiresAt = at + trustSeconds;
      db.prepare(`INSERT INTO trusted_devices VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash,label=excluded.label,
        last_seen_at=excluded.last_seen_at,expires_at=excluded.expires_at`)
        .run(id, claims.sub, digest(token), label, user.auth_version, timestamp(), timestamp(), expiresAt);
      db.prepare('UPDATE sessions SET device_id=? WHERE id=? AND account=?').run(id, current.id, claims.sub);
      authAudit(db, claims.sub, 'device.remembered', id);
      return {id, token, expiresAt};
    });
    if (result.denied) throw new DomainError(result.denied, result.message);
    return cookieResponse({status: 'remembered', id: result.id, expiresAt: result.expiresAt}, result.token, trustSeconds);
  }

  function forget(req, claims, id) {
    const result = tx(() => {
      const current = activeSession(db, claims);
      const row = db.prepare('SELECT token_hash FROM trusted_devices WHERE id=? AND account=?').get(id, claims.sub);
      if (!row) throw new DomainError(404, 'Remembered browser unavailable');
      const revoked = db.prepare(`UPDATE sessions SET revoked_at=?
        WHERE account=? AND device_id=? AND revoked_at IS NULL AND expires_at>?`)
        .run(timestamp(), claims.sub, id, now()).changes;
      db.prepare('DELETE FROM trusted_devices WHERE id=? AND account=?').run(id, claims.sub);
      authAudit(db, claims.sub, 'device.forgotten', id);
      const token = deviceCookieValue(req.headers.cookie);
      return {body: {status: 'forgotten', revoked, current: current.device_id === id}, clear: Boolean(token && digest(token) === row.token_hash)};
    });
    return result.clear ? cookieResponse(result.body, '', 0) : result.body;
  }

  return {
    onSignIn(req, account, credentialVersion, session) {
      const recognized = browser(req, account, credentialVersion);
      if (recognized) {
        db.prepare('UPDATE trusted_devices SET last_seen_at=? WHERE id=?').run(timestamp(), recognized.id);
        db.prepare('UPDATE sessions SET device_id=? WHERE id=? AND account=?').run(recognized.id, session.id, account);
        authAudit(db, account, 'device.recognized_sign_in', recognized.id);
        return 'recognized';
      } else if (hasTrust.get(account, credentialVersion, now())) {
        authAudit(db, account, 'device.unrecognized_sign_in', session.id);
        return 'unrecognized';
      }
    },
    route(req, url, claims, session) {
      if (url.pathname === '/devices' && req.method === 'GET') return list(req, claims, session);
      if (url.pathname === '/devices' && req.method === 'POST') return remember(req, claims);
      const match = url.pathname.match(/^\/devices\/([a-f0-9-]{36})$/);
      if (match && req.method === 'DELETE') return forget(req, claims, match[1]);
      throw new DomainError(404, 'Remembered browser route unavailable');
    },
  };
}

import {createHmac} from 'node:crypto';
import {DomainError} from './domain.mjs';

export function loginThrottle(db, secret) {
  db.exec(`CREATE TABLE IF NOT EXISTS login_attempts (
    login_key TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    last_failure INTEGER NOT NULL,
    retry_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS login_attempts_expiry ON login_attempts(last_failure);`);
  const inflight = new Map();
  const now = () => Math.floor(Date.now() / 1000);
  const idleWindow = 900;
  const read = db.prepare('SELECT failures,last_failure,retry_at FROM login_attempts WHERE login_key=?');
  const write = db.prepare(`INSERT INTO login_attempts VALUES(?,?,?,?) ON CONFLICT(login_key) DO UPDATE SET
    failures=excluded.failures,last_failure=excluded.last_failure,retry_at=excluded.retry_at`);
  const remove = db.prepare('DELETE FROM login_attempts WHERE login_key=?');
  const prune = db.prepare('DELETE FROM login_attempts WHERE login_key IN (SELECT login_key FROM login_attempts WHERE last_failure<=? ORDER BY last_failure LIMIT 64)');
  const limited = () => new DomainError(429, 'Too many sign-in attempts. Wait a moment and try again, or reset your password.');

  return {
    key(email) {
      return createHmac('sha256', secret).update('password-login:'+email).digest('hex');
    },
    async check(key, work) {
      if ((read.get(key)?.retry_at ?? 0) > now() || (inflight.get(key) ?? 0) >= 2) throw limited();
      inflight.set(key, (inflight.get(key) ?? 0) + 1);
      try { return await work(); }
      finally {
        const remaining = inflight.get(key) - 1;
        if (remaining) inflight.set(key, remaining);
        else inflight.delete(key);
      }
    },
    failed(key) {
      const at = now();
      const previous = read.get(key);
      const failures = previous && previous.last_failure > at - idleWindow ? Math.min(previous.failures + 1, 12) : 1;
      const delay = failures < 5 ? 0 : Math.min(30, 2 ** (failures - 4));
      write.run(key, failures, at, at + delay);
      prune.run(at - idleWindow);
    },
    clear(key) { remove.run(key); },
  };
}

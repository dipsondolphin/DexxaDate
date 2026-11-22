import {checkAccountSession, sign} from './runtime.mjs';
import {DomainError} from './domain.mjs';

const base = '/profiles/me/saved';
const limit = 40;

export function savedProfiles(db, {identities, present}) {
  db.exec(`CREATE TABLE IF NOT EXISTS saved_profiles(
    account TEXT NOT NULL, subject TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(account,subject), CHECK(account<>subject)
  );
  CREATE INDEX IF NOT EXISTS saved_profiles_subject ON saved_profiles(subject);`);
  const list = db.prepare('SELECT subject FROM saved_profiles WHERE account=? ORDER BY created_at DESC,subject');
  const exists = db.prepare('SELECT 1 FROM saved_profiles WHERE account=? AND subject=?');
  const remove = db.prepare('DELETE FROM saved_profiles WHERE account=? AND subject=?');
  const read = db.prepare("SELECT * FROM profiles WHERE id=? AND is_draft=0 AND discovery_visibility='discoverable'");

  async function available(req, account, subjects) {
    if (!subjects.length) return [];
    const [authority, exclusions] = await Promise.all([
      identities(subjects),
      fetch((process.env.RELATIONSHIP_URL || 'http://127.0.0.1:4102') + '/internal/exclusions', {
        headers: {Authorization: req.headers.authorization},
        signal: AbortSignal.timeout(1200),
      }).then(async response => {
        if (!response.ok) throw Error();
        const blocked = await response.json();
        if (!Array.isArray(blocked)) throw Error();
        return new Set(blocked);
      }).catch(() => { throw new DomainError(503, 'Saved profiles are unavailable while safety checks are offline.'); }),
    ]);
    const allowed = new Map(authority.filter(item => item.verified && item.gender !== account.gender && !exclusions.has(item.id))
      .map(item => [item.id, item.gender]));
    return subjects.flatMap(id => {
      const row = allowed.has(id) && read.get(id);
      return row ? [{...row, gender: allowed.get(id), verified: 1}] : [];
    });
  }

  async function discovered(account, subject) {
    try {
      const response = await fetch((process.env.MEMBERSHIP_URL || 'http://127.0.0.1:4105') + '/internal/discovery-receipt', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + sign({
          sub: 'profile-service', scope: 'discovery-receipt', account,
        })},
        body: JSON.stringify({subject}),
        signal: AbortSignal.timeout(1200),
      });
      if (!response.ok) throw Error();
      return (await response.json()).discovered === true;
    } catch {
      throw new DomainError(503, 'Previous discovery could not be checked. Please try again.');
    }
  }

  return async (req, url, account) => {
    const suffix = url.pathname.slice(base.length);
    if (req.method === 'GET' && !suffix) {
      if (!account.verified) throw new DomainError(403, 'Identity verification is required to open saved profiles.');
      const subjects = list.all(account.sub).map(row => row.subject);
      const visible = await available(req, account, subjects);
      return {items: visible.map(present), unavailable: subjects.length - visible.length, limit};
    }
    if (req.method === 'DELETE' && !suffix) {
      if (!account.verified) throw new DomainError(403, 'Identity verification is required to check saved profiles.');
      const subjects = list.all(account.sub).map(row => row.subject);
      const visible = new Set((await available(req, account, subjects)).map(row => row.id));
      await checkAccountSession(req);
      db.exec('BEGIN IMMEDIATE');
      try {
        let removed = 0;
        for (const id of subjects) if (!visible.has(id)) removed += remove.run(account.sub, id).changes;
        db.exec('COMMIT');
        return {removed};
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    if (!/^\/[A-Za-z0-9_-]{1,128}$/.test(suffix) || suffix.slice(1) === account.sub) {
      throw new DomainError(404, 'Member unavailable.');
    }
    const id = suffix.slice(1);
    if (req.method === 'DELETE') {
      remove.run(account.sub, id);
      return {saved: false};
    }
    if (req.method !== 'PUT') throw new DomainError(405, 'Method not allowed.');
    if (!account.verified) throw new DomainError(403, 'Identity verification is required to save a profile.');
    if (!(await available(req, account, [id])).length) throw new DomainError(404, 'Member unavailable.');
    if (!exists.get(account.sub, id) && !await discovered(account.sub, id)) throw new DomainError(404, 'Member unavailable.');
    const current = await checkAccountSession(req);
    if (!current.verified) throw new DomainError(403, 'Identity verification is required to save a profile.');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!read.get(id)) throw new DomainError(404, 'Member unavailable.');
      if (!exists.get(account.sub, id)) {
        if (list.all(account.sub).length >= limit) throw new DomainError(409, 'Remove a saved profile before adding another.');
        db.prepare('INSERT INTO saved_profiles VALUES(?,?,?)').run(account.sub, id, new Date().toISOString());
      }
      db.exec('COMMIT');
      return {saved: true};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}

import {checkAccountSession, json} from './runtime.mjs';
import {DomainError} from './domain.mjs';

export const discoveryFilters = [
  'city', 'country', 'relationshipGoal', 'languages', 'educationLevel', 'petPreference',
  'foodPreferences', 'sports', 'workStyle',
];

const limit = 8;
const base = '/saved-searches';
const idPattern = /^\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function searchInput(value) {
  const {name, filters} = value;
  if (typeof name !== 'string' || !name.trim() || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name) ||
      !filters || typeof filters !== 'object' || Array.isArray(filters)) {
    throw new DomainError(400, 'Enter a name and at least one discovery filter.');
  }
  const result = {};
  for (const [key, filter] of Object.entries(filters).sort()) {
    if (!discoveryFilters.includes(key) || typeof filter !== 'string' ||
        filter.length > 100 || /[\u0000-\u001f\u007f]/.test(filter)) {
      throw new DomainError(400, 'A saved search contains an invalid filter.');
    }
    if (filter.trim()) result[key] = filter.trim();
  }
  if (!Object.keys(result).length) throw new DomainError(400, 'Select at least one filter.');
  return {name: name.trim(), filters: JSON.stringify(result)};
}

const view = row => ({id: row.id, name: row.name, filters: JSON.parse(row.filters), createdAt: row.created_at});

export function savedSearches(db, plan) {
  db.exec(`CREATE TABLE IF NOT EXISTS saved_searches (
    account TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, filters TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(account,id)
  );`);
  const list = db.prepare('SELECT id,name,filters,created_at FROM saved_searches WHERE account=? ORDER BY created_at DESC,id');
  const find = db.prepare('SELECT id,name,filters,created_at FROM saved_searches WHERE account=? AND id=?');
  const insert = db.prepare('INSERT INTO saved_searches VALUES(?,?,?,?,?)');
  const remove = db.prepare('DELETE FROM saved_searches WHERE account=? AND id=?');
  return async (req, url, actor) => {
    if (actor.scope) throw new DomainError(403, 'Member session required.');
    const suffix = url.pathname.slice(base.length);
    if (!suffix && req.method === 'GET') return {
      canSave: (await plan(actor.sub)).advancedFilters,
      limit,
      items: list.all(actor.sub).map(view),
    };
    if (!idPattern.test(suffix)) throw new DomainError(404, 'Saved search unavailable.');
    const id = suffix.slice(1);
    if (req.method === 'DELETE') {
      remove.run(actor.sub, id);
      return {removed: true};
    }
    if (req.method !== 'PUT') throw new DomainError(405, 'Method not allowed.');
    const input = searchInput(await json(req));
    const member = await checkAccountSession(req);
    if (!(await plan(member.sub)).advancedFilters) throw new DomainError(403, 'Saved searches require Solace Plus or above.');
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = find.get(member.sub, id);
      if (existing && (existing.name !== input.name || existing.filters !== input.filters)) {
        throw new DomainError(409, 'This search was already saved with different filters.');
      }
      if (!existing) {
        if (list.all(member.sub).length >= limit) throw new DomainError(409, 'Remove a saved search before adding another.');
        insert.run(member.sub, id, input.name, input.filters, new Date().toISOString());
      }
      const result = view(find.get(member.sub, id));
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}

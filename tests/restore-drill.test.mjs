import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {restoreDrill} from '../scripts/restore-drill.mjs';

test('restore drill distinguishes a readable snapshot from one with broken references', async t => {
  const from = await mkdtemp(path.join(tmpdir(), 'dexxadate-restore-test-'));
  t.after(() => rm(from, {recursive:true, force:true}));
  const db = new DatabaseSync(path.join(from, 'auth.sqlite'));
  try {
    db.exec(`PRAGMA foreign_keys=OFF;
      CREATE TABLE accounts(id INTEGER PRIMARY KEY);
      CREATE TABLE sessions(account_id INTEGER REFERENCES accounts(id));
      INSERT INTO sessions VALUES (7);`);
    const broken = await restoreDrill({from});
    assert.equal(broken.stores.find(row => row.store === 'auth').status, 'unavailable_or_invalid');
    db.exec('INSERT INTO accounts VALUES (7)');
    const repaired = await restoreDrill({from});
    assert.equal(repaired.stores.find(row => row.store === 'auth').status, 'verified');
    assert.equal(repaired.ok, false); // Other required stores are absent.
    assert.ok(Number.isInteger(repaired.elapsedMs) && repaired.elapsedMs >= 0);
  } finally { db.close(); }
});

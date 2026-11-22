import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';

test('fraud queues expose minimal signals and enforce independent, versioned review', {timeout: 60000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'solace-fraud-review-'));
  const secret = randomBytes(48).toString('hex');
  const ports = {gateway: 21800, auth: 21801, relationships: 21802, web: 21808};
  const children = [];
  const databases = [];
  t.after(async () => {
    databases.forEach(db => db.close());
    await Promise.all(children.map(child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const stopped = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      return stopped;
    }));
    assert.ok(path.resolve(directory).startsWith(path.resolve(tmpdir()) + path.sep + 'solace-fraud-review-'));
    await rm(directory, {recursive: true, force: true});
  });
  const origin = name => 'http://127.0.0.1:' + ports[name];
  for (const name of ['auth', 'relationships', 'gateway', 'web']) {
    const child = spawn(process.execPath, [name === 'web' ? 'server.mjs' : 'services/' + name + '.mjs'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: {...process.env, TOKEN_SECRET: secret, PORT: String(ports[name]), WEB_PORT: String(ports.web),
        HOST: '127.0.0.1', DB_PATH: path.join(directory, name + '.sqlite'), AUTH_URL: origin('auth'),
        RELATIONSHIP_URL: origin('relationships'), GATEWAY_URL: origin('gateway'),
        IDENTITY_MODE: 'off', CALLS_MODE: 'off', AUTH_EMAIL_MODE: 'local'},
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    let ready = false;
    for (let attempt = 0; attempt < 180; attempt++) {
      try { if ((await fetch(origin(name) + (name === 'web' ? '/' : '/health'))).ok) { ready = true; break; } } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.ok(ready, errors || name + ' did not start');
  }
  const auth = new DatabaseSync(path.join(directory, 'auth.sqlite'));
  const relationships = new DatabaseSync(path.join(directory, 'relationships.sqlite'));
  databases.push(auth, relationships);
  const createActor = (sub, role, mfa = false) => {
    const token = fixtureToken(directory, secret, {sub, mfa});
    if (role) relationships.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(sub, role, new Date().toISOString());
    return token;
  };
  const admin = createActor('fraud-admin', 'global_admin', true);
  const security = createActor('fraud-security', 'security', true);
  const support = createActor('fraud-support', 'support', true);
  const noMfa = createActor('fraud-password', 'admin');
  const reporter = createActor('fraud-reporter');
  const subject = createActor('fraud-target', 'admin', true);
  const worker = fixtureToken(directory, secret, {sub: 'identity-worker', scope: 'identity-worker'});
  async function call(route, token, method = 'GET', body) {
    const response = await fetch(origin('web') + '/api/' + route, {
      method, headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    return {status: response.status, data: await response.json()};
  }
  const reports = 'relationships/staff/fraud';
  const identity = 'auth/identity/staff/fraud';
  for (const route of [reports, identity]) {
    for (const token of [reporter, support, noMfa, worker]) assert.equal((await call(route, token)).status, 403);
    assert.equal((await call(route, null)).status, 401);
  }
  relationships.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('fraud-thread','fraud-reporter','fraud-target','accepted')").run();
  const report = await call('relationships/connections/fraud-thread/report', reporter, 'POST', {
    reason: 'romance-scam', details: 'Fictional private report text', block: false,
  });
  assert.equal(report.status, 200);
  const reference = report.data.id;
  const insertReport = relationships.prepare('INSERT INTO reports(id,reporter,subject,connection_id,reason,status,details,created_at) VALUES(?,?,?,?,?,?,?,?)');
  const now = new Date().toISOString();
  for (const [author, state, observed] of [
    ['fraud-reporter', 'received', now],
    ['another-reporter', 'received', now],
    ['dismissed-reporter', 'dismissed', now],
    ['old-reporter', 'resolved', new Date(Date.now() - 31 * 86400000).toISOString()],
  ]) insertReport.run(randomUUID(), author, 'fraud-target', 'fraud-thread', 'financial-solicitation', state, 'Hidden private text', observed);
  assert.equal((await call(reports, subject)).data.items.length, 0);
  assert.equal((await call(reports + '/' + reference, subject)).status, 404);
  assert.equal((await call(reports + '?before=bad', admin)).status, 400);
  const detail = (await call(reports + '/' + reference, admin)).data;
  assert.equal(detail.signal, 'romance-scam');
  assert.equal(detail.distinctReporters, 2);
  assert.equal(detail.reporter, undefined);
  assert.ok(!JSON.stringify(detail).includes('Fictional private report text'));
  const evidence = await call(reports + '/' + reference + '/evidence', security);
  assert.deepEqual(evidence.data, {details: 'Fictional private report text', status: 'received'});
  assert.equal((await call(reports + '/' + reference + '/evidence', support)).status, 403);
  assert.equal(relationships.prepare("SELECT count(*) AS n FROM operations_audit WHERE reference=? AND event='fraud.evidence_viewed'").get(reference).n, 1);
  const body = {version: detail.version, sourceVersion: detail.sourceVersion, status: 'escalated', note: 'Reviewed the signal and requested further investigation.'};
  assert.equal((await call(reports + '/' + reference, admin, 'PATCH', {...body, note: 'short'})).status, 400);
  relationships.prepare('UPDATE reports SET version=version+1 WHERE id=?').run(reference);
  assert.equal((await call(reports + '/' + reference, admin, 'PATCH', body)).status, 409);
  body.sourceVersion++;
  const decisions = await Promise.all([
    call(reports + '/' + reference, admin, 'PATCH', body),
    call(reports + '/' + reference, security, 'PATCH', body),
  ]);
  assert.deepEqual(decisions.map(r => r.status).sort(), [200, 409]);
  const decided = (await call(reports + '/' + reference, admin)).data;
  assert.equal(decided.status, 'escalated');
  assert.equal(decided.history.length, 1);
  assert.equal(decided.history[0].note, body.note);
  assert.equal((await call(reports + '?status=escalated', security)).data.items[0].reference, reference);
  assert.equal(relationships.prepare('SELECT status FROM connections WHERE id=?').get('fraud-thread').status, 'accepted');
  assert.equal(auth.prepare('SELECT count(*) AS n FROM moderation_cases').get().n, 0);

  for (let index = 0; index < 31; index++) {
    insertReport.run(randomUUID(), 'fixture', 'subject-' + index, 'fraud-thread', 'impersonation', 'received', '', now);
  }
  const first = (await call(reports + '?status=new', admin)).data;
  const second = (await call(reports + '?status=new&before=' + first.nextCursor, admin)).data;
  assert.equal(first.items.length, 30);
  assert.equal(new Set([...first.items, ...second.items].map(row => row.reference)).size, 34);

  const insertAttempt = auth.prepare(`INSERT INTO identity_attempts
    (id,account,client_id,request_hash,mode,country,consent_version,consent_at,provider_session_id,
     status,reason_code,created_at,updated_at,expires_at,redaction_state)
    VALUES(?,?,?,?,?,'NG','fixture',?,?,'rejected','duplicate_document',?,?,?,?)`);
  const attempt = randomUUID();
  for (const [id, mode, redaction] of [[attempt, 'live', 'none'], [randomUUID(), 'test', 'none'], [randomUUID(), 'live', 'requested']]) {
    insertAttempt.run(id, 'fraud-target', randomUUID(), 'PRIVATE-HASH', mode, now, 'PRIVATE-SESSION-' + id, now, now, Date.now() + 600000, redaction);
  }
  const conflicts = (await call(identity, security)).data;
  assert.deepEqual(conflicts.items.map(row => row.reference), [attempt]);
  assert.equal((await call(identity + '/' + attempt, subject)).status, 404);
  const conflict = (await call(identity + '/' + attempt, security)).data;
  assert.equal(conflict.distinctReporters, null);
  assert.ok(!JSON.stringify(conflict).includes('PRIVATE-'));
  assert.equal((await call(identity + '/' + attempt, security, 'PATCH', {...body, sourceVersion: conflict.sourceVersion, status: 'closed'})).status, 200);
  assert.equal((await call(identity + '/' + attempt, admin)).data.history[0].status, 'closed');
  auth.prepare("UPDATE identity_attempts SET redaction_state='requested' WHERE id=?").run(attempt);
  assert.equal((await call(identity + '/' + attempt, admin)).status, 404);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {privateExport} from '../services/privacy-export.mjs';

test('support threads preserve legacy replies and enforce owner, role, idempotency and history boundaries', {timeout: 30000}, async t => {
  const temp = path.resolve(tmpdir());
  const dir = await mkdtemp(path.join(temp, 'solace-support-thread-'));
  const secret = randomBytes(48).toString('hex');
  const ports = {gateway: 22890, auth: 22891, relationships: 22892};
  const origin = name => 'http://127.0.0.1:' + ports[name];
  const children = [];
  let db;
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  }
  t.after(async () => {
    db?.close();
    await Promise.all(children.map(stop));
    assert.equal(path.dirname(path.resolve(dir)), temp);
    assert.match(path.basename(dir), /^solace-support-thread-[a-z0-9]+$/i);
    await rm(dir, {recursive: true, force: true});
  });
  async function start(name) {
    const child = spawn(process.execPath, [`services/${name}.mjs`], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: {...process.env, TOKEN_SECRET: secret, HOST: '127.0.0.1', PORT: String(ports[name]),
        DB_PATH: path.join(dir, name + '.sqlite'), AUTH_URL: origin('auth'), RELATIONSHIP_URL: origin('relationships')},
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(origin(name) + '/health')).ok) return child; } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error(errors || name + ' not ready');
  }
  await start('auth');
  const relationships = await start('relationships');
  await start('gateway');
  db = new DatabaseSync(path.join(dir, 'relationships.sqlite'));
  const actors = {};
  for (const [sub, role, mfa] of [
    ['owner', '', false], ['other', '', false], ['support', 'support', true],
    ['another-support', 'support', true], ['admin', 'admin', true], ['security', 'security', true],
    ['support-no-mfa', 'support', false],
  ]) {
    actors[sub] = fixtureToken(dir, secret, {sub, mfa});
    if (role) db.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(sub, role, new Date().toISOString());
  }
  const scoped = fixtureToken(dir, secret, {sub: 'owner', scope: 'test-service'});
  async function call(route, who = 'owner', body, method = body ? 'POST' : 'GET') {
    const r = await fetch(origin('gateway') + '/api/relationships/' + route, {
      method,
      headers: {Authorization: 'Bearer ' + (actors[who] ?? scoped), 'Content-Type': 'application/json'},
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.match(r.headers.get('cache-control') ?? '', /no-store/);
    return {status: r.status, data: await r.json()};
  }
  const legacy = randomUUID();
  const createdAt = '2026-10-01T12:00:00.000Z';
  const updatedAt = '2026-10-01T13:00:00.000Z';
  db.prepare(`INSERT INTO support_tickets(id,account,category,subject,body,status,reply,version,created_at,updated_at,assigned_to)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(legacy, 'owner', 'technical', 'Fictional ticket',
    'Original request text.', 'in_progress', 'Earlier staff reply.', 7, createdAt, updatedAt, 'support');
  await stop(relationships);
  const restarted = await start('relationships');
  const ticketPath = `support/tickets/${legacy}/messages`;
  const staffPath = `staff/tickets/${legacy}/messages`;
  const oldStaffPath = `staff/tickets/${legacy}`;
  const initial = (await call(ticketPath)).data;
  assert.equal(initial.ticket.body, 'Original request text.');
  assert.equal(initial.ticket.version, 7);
  assert.equal(initial.ticket.account, undefined);
  assert.deepEqual(initial.items.map(({id, ...item}) => item), [
    {side: 'staff', body: 'Earlier staff reply.', created_at: updatedAt},
  ]);
  assert.equal((await call(ticketPath + '?before=oops')).status, 400);
  assert.equal((await call(ticketPath, 'other')).status, 404);
  assert.equal((await call(ticketPath, 'scoped')).status, 403);
  assert.equal((await call(staffPath, 'owner')).status, 403);
  assert.equal((await call(staffPath, 'support-no-mfa')).status, 403);
  assert.equal((await call(staffPath, 'security')).status, 403);
  assert.deepEqual((await call(staffPath, 'support')).data, initial);

  const followup = {body: 'One more fictional detail.', version: 7, requestId: randomUUID()};
  assert.equal((await call(ticketPath, 'other', followup)).status, 404);
  assert.equal((await call(staffPath, 'another-support', followup)).status, 403);
  assert.equal((await call(ticketPath, 'owner', {...followup, body: '  '})).status, 400);
  const accepted = await call(ticketPath, 'owner', followup);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.ticket.version, 8);
  assert.equal(accepted.data.message.side, 'member');
  assert.deepEqual((await call(ticketPath, 'owner', followup)).data, accepted.data);
  assert.equal((await call(ticketPath, 'owner', {...followup, body: 'Different text.'})).status, 409);
  assert.equal((await call(staffPath, 'support', {...followup, requestId: randomUUID()})).status, 409);

  const response = {body: 'A new fictional staff response.', version: 8, requestId: randomUUID()};
  const otherResponse = {...response, requestId: randomUUID()};
  const responses = await Promise.all([
    call(staffPath, 'support', response), call(staffPath, 'admin', otherResponse),
  ]);
  assert.deepEqual(responses.map(value => value.status).sort(), [200, 409]);
  assert.equal((await call('support/tickets')).data[0].reply, response.body);
  const memberNotice = (await call('notifications')).data.items;
  assert.equal(memberNotice.length, 1);
  assert.equal(memberNotice[0].kind, 'support');
  const staffNotice = (await call('notifications', 'support')).data.items;
  assert.equal(staffNotice.length, 1);
  assert.equal(staffNotice[0].kind, 'staff');
  assert.doesNotMatch(JSON.stringify([memberNotice, staffNotice]), /fictional detail|staff response/);

  const update = {status: 'in_progress', version: 9, note: 'Internal fictional handling note.'};
  assert.equal((await call(oldStaffPath, 'support', update, 'PATCH')).status, 200);
  assert.equal((await call('support/tickets')).data[0].reply, response.body);
  const legacyNewReply = 'Reply from the older staff client.';
  assert.equal((await call(oldStaffPath, 'support', {...update, version: 10, reply: legacyNewReply}, 'PATCH')).status, 200);
  assert.equal((await call(oldStaffPath, 'support', {...update, version: 11, reply: legacyNewReply}, 'PATCH')).status, 200);
  const afterUpdate = (await call(ticketPath)).data;
  assert.deepEqual(afterUpdate.items.map(item => item.body),
    ['Earlier staff reply.', followup.body, response.body, legacyNewReply]);
  assert.doesNotMatch(JSON.stringify(afterUpdate), /Internal fictional handling note/);
  const exported = privateExport(db, 'relationships', 'owner').datasets.supportMessages;
  assert.deepEqual(exported.map(item => item.body), afterUpdate.items.map(item => item.body));
  assert.deepEqual(privateExport(db, 'relationships', 'other').datasets.supportMessages, []);
  assert.equal((await call(oldStaffPath, 'support', {...update, version: 12, status: 'resolved'}, 'PATCH')).status, 200);
  assert.equal((await call(ticketPath, 'owner', {...followup, requestId: randomUUID(), version: 13})).status, 409);
  assert.equal((await call(oldStaffPath, 'support', {...update, version: 13}, 'PATCH')).status, 200);

  const oldTime = '2026-10-02T13:00:00.000Z';
  const seed = db.prepare(`INSERT INTO support_ticket_messages(ticket_id,account,side,body,created_at)
    VALUES(?,?,'member',?,?)`);
  for (let i = 0; i < 29; i++) seed.run(legacy, 'owner', 'Fictional archived reply ' + i, oldTime);
  const first = (await call(ticketPath)).data;
  assert.equal(first.items.length, 25);
  assert.ok(first.nextCursor);
  const second = (await call(ticketPath + '?before=' + first.nextCursor)).data;
  assert.equal(second.nextCursor, null);
  assert.equal(second.items.length, 8);
  const ids = [...second.items, ...first.items].map(item => item.id);
  assert.deepEqual(ids, [...new Set(ids)].sort((a, b) => a - b));

  const addTicket = db.prepare(`INSERT INTO support_tickets
    (id,account,category,subject,body,status,created_at,updated_at,assigned_to,priority,escalated)
    VALUES(?,?, 'billing', ?, 'Private ticket body', 'open', ?, ?, ?, ?, ?)`);
  const newerDate = '2026-10-07T13:00:00.000Z';
  const pageFixtureIds = Array.from({length: 33}, () => randomUUID());
  for (const id of pageFixtureIds) {
    addTicket.run(id, 'owner', 'Facture ÉLÉGANTE', newerDate, newerDate, 'support', 'high', 1);
  }
  const outsiderTicket = randomUUID();
  addTicket.run(outsiderTicket, 'other', 'Facture ÉLÉGANTE', newerDate, newerDate, '', 'urgent', 0);
  const memberSearch = 'support/tickets/search', staffSearch = 'staff/tickets/search';
  const filter = {q: '  facture élégante  ', status: 'open', category: 'billing'};
  const memberFirst = (await call(memberSearch, 'owner', filter)).data;
  const expectedIds = pageFixtureIds.slice().sort().reverse();
  assert.deepEqual(memberFirst.items.map(item => item.id), expectedIds.slice(0, 25));
  assert.ok(memberFirst.nextCursor);
  assert.doesNotMatch(JSON.stringify(memberFirst), /Private ticket body|assigned_to|priority|escalated|request_id/);
  const cursorPayload = JSON.parse(Buffer.from(memberFirst.nextCursor.split('.')[0], 'base64url'));
  assert.equal(cursorPayload.scope, 'support-cursor');
  assert.doesNotMatch(JSON.stringify(cursorPayload), /facture|billing/i);
  assert.equal((await call(memberSearch, 'other', {...filter, before: memberFirst.nextCursor})).status, 400);
  assert.equal((await call(memberSearch, 'owner', {...filter, status: 'all', before: memberFirst.nextCursor})).status, 400);
  assert.equal((await call(memberSearch, 'owner', {...filter, before: 'invalid'})).status, 400);
  assert.equal((await call(memberSearch, 'owner', {...filter, assignment: 'mine'})).status, 400);
  assert.equal((await call(memberSearch, 'owner', {...filter, status: 'unknown'})).status, 400);
  assert.equal((await call(memberSearch, 'owner', {...filter, q: 'x'.repeat(121)})).status, 400);
  assert.deepEqual((await call(memberSearch, 'owner', {...filter, q: 'Private ticket body'})).data.items, []);
  assert.deepEqual((await call(memberSearch, 'owner', {...filter, q: '%' })).data.items, []);
  assert.deepEqual((await call(memberSearch, 'other', filter)).data.items.map(item => item.id), [outsiderTicket]);
  assert.deepEqual((await call(memberSearch, 'owner', {...filter, q: expectedIds[0]})).data.items.map(item => item.id), [expectedIds[0]]);
  db.prepare('UPDATE support_tickets SET updated_at=? WHERE id=?').run(newerDate, expectedIds.at(-1));
  const inserted = randomUUID();
  const latestDate = '2026-10-08T13:00:00.000Z';
  addTicket.run(inserted, 'owner', 'Facture ÉLÉGANTE', latestDate, latestDate, '', 'urgent', 0);
  const memberSecond = (await call(memberSearch, 'owner', {...filter, before: memberFirst.nextCursor})).data;
  assert.deepEqual(memberSecond.items.map(item => item.id), expectedIds.slice(25));
  assert.equal(memberSecond.nextCursor, null);
  assert.equal((await call(staffSearch, 'security', filter)).status, 403);
  assert.equal((await call(staffSearch, 'support-no-mfa', filter)).status, 403);
  assert.equal((await call(staffSearch, 'support', {...filter, before: memberFirst.nextCursor})).status, 400);
  assert.deepEqual((await call(staffSearch, 'support', {...filter, assignment:'mine', priority:'high'})).data.items.map(item => item.id),
    expectedIds.slice(0, 25));
  assert.deepEqual((await call(staffSearch, 'support', {...filter, assignment:'unassigned', priority:'urgent'})).data.items.map(item => item.id),
    [inserted, outsiderTicket]);
  assert.deepEqual((await call(staffSearch, 'support', {...filter, assignment:'escalated', priority:'urgent'})).data.items, []);

  db.prepare('DELETE FROM staff_members WHERE account=?').run('support');
  assert.equal((await call(staffPath, 'support')).status, 403);
  const authDb = new DatabaseSync(path.join(dir, 'auth.sqlite'));
  try {
    authDb.prepare('UPDATE sessions SET revoked_at=? WHERE account=?').run(updatedAt, 'owner');
  } finally {
    authDb.close();
  }
  assert.equal((await call(ticketPath)).status, 401);
  await stop(restarted);
  await start('relationships');
  const durable = (await call(staffPath, 'admin')).data;
  assert.deepEqual(durable.items.map(item => item.id), first.items.map(item => item.id));
  assert.equal(db.prepare(`SELECT count(*) AS total FROM support_ticket_messages WHERE ticket_id=? AND body=?`)
    .get(legacy, 'Earlier staff reply.').total, 1);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes, randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {dateSafetyNotice} from '../services/date-safety-store.mjs';
import {notificationNotice} from '../services/notification-store.mjs';
import {privateExport} from '../services/privacy-export.mjs';
import {fixtureToken} from './identity-fixture.mjs';

const consent = {noticeVersion: dateSafetyNotice, consent: true};

async function system(t, base) {
  const root = await mkdtemp(path.join(tmpdir(), 'solace-date-safety-'));
  const secret = randomBytes(48).toString('hex');
  const key = randomBytes(32).toString('hex');
  const ports = {gateway: base, auth: base + 1, relationships: base + 2, web: base + 8};
  const origin = 'http://127.0.0.1:' + ports.web;
  const children = [];
  const databases = [];
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  }
  t.after(async () => {
    for (const db of databases) db.close();
    await Promise.all(children.map(stop));
    assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep + 'solace-date-safety-'));
    await rm(root, {recursive: true, force: true});
  });
  async function start(name) {
    const child = spawn(process.execPath, [name === 'web' ? 'server.mjs' : `services/${name}.mjs`], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env, TOKEN_SECRET: secret, CHAT_PHOTO_ENCRYPTION_KEY: key,
        CALLS_MODE: 'off', IDENTITY_MODE: 'off', AUTH_EMAIL_MODE: 'local',
        NOTIFICATION_EMAIL_MODE: 'local', HOST: '127.0.0.1', PORT: String(ports[name]),
        WEB_PORT: String(ports.web), DB_PATH: path.join(root, name + '.sqlite'),
        AUTH_URL: 'http://127.0.0.1:' + ports.auth, GATEWAY_URL: 'http://127.0.0.1:' + ports.gateway,
        RELATIONSHIP_URL: 'http://127.0.0.1:' + ports.relationships,
      },
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', chunk => {errors += chunk;});
    for (let attempt = 0; attempt < 200; attempt++) {
      try {
        if ((await fetch('http://127.0.0.1:' + ports[name] + (name === 'web' ? '/' : '/health'))).ok) return child;
      } catch {}
      if (child.exitCode !== null) throw new Error(errors || name + ' exited');
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error(name + ' did not start. ' + errors);
  }
  await start('auth');
  let relationships = await start('relationships');
  await start('gateway');
  await start('web');
  const db = new DatabaseSync(path.join(root, 'relationships.sqlite'));
  const auth = new DatabaseSync(path.join(root, 'auth.sqlite'));
  databases.push(db, auth);
  const owner = fixtureToken(root, secret, {sub: 'date-owner'});
  const contact = fixtureToken(root, secret, {sub: 'date-contact'});
  const stranger = fixtureToken(root, secret, {sub: 'date-stranger', mfa: true});
  db.prepare("INSERT INTO staff_members VALUES('date-stranger','global_admin','now')").run();
  const worker = fixtureToken(root, secret, {sub: 'notification-worker', scope: 'notification-worker'});
  async function call(route, {token = owner, method = 'GET', body, internal = false} = {}) {
    const url = internal ? 'http://127.0.0.1:' + ports.relationships + route : origin + '/api/relationships/' + route;
    const result = await fetch(url, {
      method,
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.match(result.headers.get('cache-control') || '', /no-store/);
    return {status: result.status, data: await result.json()};
  }
  const post = (route, body, token) => call(route, {method: 'POST', body, token});
  const read = token => call('date-safety', {token});
  const issue = token => post('date-safety/codes', consent, token ?? contact);
  const link = code => post('date-safety/contacts/link', {...consent, code, label: 'PRIVATE CONTACT LABEL'});
  async function pair() {
    const issued = await issue();
    assert.equal(issued.status, 200);
    const result = await link(issued.data.code);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data.id;
  }
  const tick = token => call('/internal/date-safety/run', {token: token ?? worker, internal: true, method: 'POST', body: {}});
  return {
    db, auth, key, owner, contact, stranger, worker, call, post, read, issue, link, pair, tick,
    async restart() {await stop(relationships); relationships = await start('relationships');},
  };
}

function plan(contactId = null, extra = {}) {
  const startsAt = Date.now() + 600000;
  return {
    ...consent, id: randomUUID(), title: 'Coffee with a friend', venue: 'PRIVATE VENUE FIXTURE',
    startsAt, dueAt: startsAt + 3600000, contactId, ...extra,
  };
}

test('trusted contact enrollment and plan visibility through the member web API', {timeout: 60000}, async t => {
  const s = await system(t, 21700);
  assert.equal((await s.read(null)).status, 401);
  assert.equal((await s.read(s.worker)).status, 403);
  assert.equal((await s.tick(s.owner)).status, 403);
  assert.equal((await s.post('internal/date-safety/run', {}, s.worker)).status, 403);
  assert.equal((await s.post('date-safety/codes', {consent: false}, s.contact)).status, 400);
  const old = (await s.issue()).data.code;
  const code = (await s.issue()).data.code;
  assert.equal((await s.link(old)).status, 404);
  assert.equal((await s.post('date-safety/contacts/link', {...consent, code, label: 'Myself'}, s.contact)).status, 404);
  assert.ok(!JSON.stringify(s.db.prepare('SELECT * FROM trusted_contact_codes').all()).includes(code));
  const outcomes = await Promise.all([s.link(code), s.link(code)]);
  assert.deepEqual(outcomes.map(r => r.status).sort(), [200, 404]);
  const contactId = outcomes.find(r => r.status === 200).data.id;
  assert.ok(!Buffer.from(s.db.prepare('SELECT label FROM trusted_date_contacts').get().label).includes(Buffer.from('PRIVATE CONTACT LABEL')));
  assert.ok(!JSON.stringify(await s.read(s.contact)).includes('PRIVATE CONTACT LABEL'));
  assert.equal((await s.post('date-safety/plans', plan(contactId), s.stranger)).status, 404);
  assert.equal((await s.post('date-safety/plans', plan(contactId, {noticeVersion: 'old'}))).status, 400);
  assert.equal((await s.post('date-safety/plans', plan(null, {dueAt: 1}))).status, 400);
  const privatePlan = plan();
  const shared = plan(contactId);
  assert.equal((await s.post('date-safety/plans', privatePlan)).status, 200);
  const created = await s.post('date-safety/plans', shared);
  assert.equal(created.status, 200);
  assert.equal((await s.post('date-safety/plans', shared)).data.id, created.data.id);
  assert.equal(s.db.prepare('SELECT count(*) n FROM date_safety_plans').get().n, 2);
  const views = (await s.read(s.contact)).data.sharedPlans;
  assert.deepEqual(views.map(p => [p.id, p.details.venue]), [[shared.id, '']]);
  assert.equal((await s.read(s.stranger)).data.sharedPlans.length, 0);
  const payload = s.db.prepare('SELECT payload FROM date_safety_plans WHERE id=?').get(shared.id).payload;
  assert.ok(!Buffer.from(payload).includes(Buffer.from(shared.title)));
  assert.ok(!Buffer.from(payload).includes(Buffer.from(shared.venue)));
  assert.equal((await s.post('date-safety/plans/' + shared.id + '/check-in', {})).status, 409);
  assert.equal((await s.post('date-safety/plans/' + shared.id + '/cancel', {}, s.contact)).status, 404);
  const originalKey = process.env.CHAT_PHOTO_ENCRYPTION_KEY;
  process.env.CHAT_PHOTO_ENCRYPTION_KEY = s.key;
  try {
    const own = privateExport(s.db, 'relationships', 'date-owner').datasets;
    const received = privateExport(s.db, 'relationships', 'date-contact').datasets;
    assert.equal(own.dateSafetyPlans.find(p => p.id === shared.id).details.venue, shared.venue);
    assert.equal(received.dateSafetyPlans.length, 0);
    assert.equal(received.trustedContactRoles[0].id, contactId);
    assert.ok(!JSON.stringify(received).includes(shared.venue));
    assert.ok(!JSON.stringify(own).includes(code));
  } finally {
    if (originalKey === undefined) delete process.env.CHAT_PHOTO_ENCRYPTION_KEY;
    else process.env.CHAT_PHOTO_ENCRYPTION_KEY = originalKey;
  }
  assert.equal((await s.post('date-safety/plans/' + shared.id + '/stop-sharing', {})).data.contactId, null);
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  assert.equal((await s.read()).data.plans.find(p => p.id === shared.id).details.venue, shared.venue);
  assert.equal((await s.post('date-safety/plans/' + shared.id + '/cancel', {})).data.details, null);
});

test('overdue check-ins survive restart and produce one private in-app notice per account', {timeout: 60000}, async t => {
  const s = await system(t, 21710);
  const contactId = await s.pair();
  const settings = (await s.call('notification-preferences', {token: s.contact})).data;
  assert.equal((await s.call('notification-preferences', {
    token: s.contact, method: 'PUT',
    body: {...settings, emailEnabled: true, emailSafety: true, consent: true, noticeVersion: notificationNotice},
  })).status, 200);
  const input = plan(contactId, {shareVenue: true});
  assert.equal((await s.post('date-safety/plans', input)).status, 200);
  assert.equal((await s.read(s.contact)).data.sharedPlans[0].details.venue, input.venue);
  s.db.prepare('UPDATE date_safety_plans SET starts_at=?,due_at=? WHERE id=?')
    .run(Date.now() - 3600000, Date.now() - 60000, input.id);
  await s.restart();
  assert.equal((await s.read(s.contact)).data.sharedPlans[0].status, 'missed');
  const results = await Promise.all([s.tick(), s.tick()]);
  assert.equal(results.reduce((count, r) => count + r.data.processed, 0), 1);
  assert.equal((await s.tick()).data.processed, 0);
  const notices = s.db.prepare("SELECT account,title,body FROM notifications WHERE event_key=? ORDER BY account").all('date.missed.' + input.id);
  assert.deepEqual(notices.map(row => row.account), ['date-contact', 'date-owner']);
  assert.ok(!JSON.stringify(notices).includes(input.venue));
  const inbox = (await s.call('notifications?category=safety', {token: s.contact})).data;
  assert.ok(inbox.items.some(row => row.category === 'safety' && row.title.includes('overdue')));
  assert.equal(s.db.prepare('SELECT count(*) n FROM notification_outbox').get().n, 0);
  for (let attempt = 0; attempt < 2; attempt++) {
    const completed = await s.post('date-safety/plans/' + input.id + '/check-in', {});
    assert.equal(completed.data.status, 'checked_in');
    assert.equal(completed.data.details, null);
  }
  assert.equal(s.db.prepare('SELECT payload FROM date_safety_plans WHERE id=?').get(input.id).payload, null);
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  assert.equal(s.db.prepare("SELECT count(*) n FROM notifications WHERE event_key=?").get('date.checked-in.' + input.id).n, 1);

  const expires = plan(contactId);
  assert.equal((await s.post('date-safety/plans', expires)).status, 200);
  s.db.prepare('UPDATE date_safety_plans SET expires_at=? WHERE id=?').run(Date.now() - 1, expires.id);
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  assert.equal((await s.read()).data.plans.find(p => p.id === expires.id).details, null);
  await s.tick();
  const row = s.db.prepare('SELECT status,payload,starts_at,due_at,contact_id FROM date_safety_plans WHERE id=?').get(expires.id);
  assert.equal(row.status, 'expired');
  assert.ok(Object.entries(row).every(([name, value]) => name === 'status' || value === null));
});

test('contact removal, blocks and current account restrictions revoke date-plan access', {timeout: 60000}, async t => {
  const s = await system(t, 21720);
  let contactId = await s.pair();
  const input = plan(contactId);
  assert.equal((await s.post('date-safety/plans', input)).status, 200);
  s.auth.prepare("UPDATE accounts SET deletion_requested_at='now' WHERE id='date-owner'").run();
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  s.auth.prepare("UPDATE accounts SET deletion_requested_at=NULL WHERE id='date-owner'").run();
  const route = 'date-safety/contacts/' + contactId;
  assert.equal((await s.call(route, {method: 'DELETE', token: s.stranger})).status, 404);
  assert.equal((await s.call(route, {method: 'DELETE', token: s.contact})).status, 200);
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  assert.equal((await s.read()).data.plans[0].contactId, null);
  contactId = await s.pair();
  const next = plan(contactId);
  assert.equal((await s.post('date-safety/plans', next)).status, 200);
  s.db.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('date-fixture-thread','date-owner','date-contact','accepted')").run();
  assert.equal((await s.post('connections/date-fixture-thread/block', {}, s.contact)).status, 200);
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  assert.equal(s.db.prepare('SELECT count(*) n FROM trusted_date_contacts').get().n, 0);
  assert.equal((await s.call('blocks/date-owner', {method: 'DELETE', token: s.contact})).status, 200);
  assert.equal((await s.read(s.contact)).data.sharedPlans.length, 0);
  assert.equal((await s.read()).data.plans.find(p => p.id === next.id).contactId, null);
});

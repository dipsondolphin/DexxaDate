import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';

test('conversation organization is private, versioned and restored by incoming messages', {timeout: 30000}, async t => {
  const temp = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(temp, 'solace-conversation-organization-'));
  const secret = randomBytes(48).toString('hex');
  const ports = {auth: 21931, relationships: 21932, gateway: 21930, web: 21938};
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
    assert.equal(path.dirname(path.resolve(root)), temp);
    assert.match(path.basename(root), /^solace-conversation-organization-[a-z0-9]+$/i);
    await rm(root, {recursive: true, force: true});
  });
  async function start(name) {
    const child = spawn(process.execPath, [name === 'web' ? 'server.mjs' : 'services/' + name + '.mjs'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: {...process.env, TOKEN_SECRET: secret, PORT: String(ports[name]), WEB_PORT: String(ports.web),
        HOST: '127.0.0.1', DB_PATH: path.join(root, name + '.sqlite'), AUTH_URL: origin('auth'),
        RELATIONSHIP_URL: origin('relationships'), GATEWAY_URL: origin('gateway'),
        PROFILE_URL: 'http://127.0.0.1:21933', AUTH_EMAIL_MODE: 'local', CALLS_MODE: 'off', IDENTITY_MODE: 'off'},
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    for (let attempt = 0; attempt < 140; attempt++) {
      try { if ((await fetch(origin(name) + (name === 'web' ? '/' : '/health'))).ok) return child; } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error(errors || name + ' did not start');
  }
  await start('auth');
  let relationships = await start('relationships');
  for (const name of ['gateway', 'web']) await start(name);
  db = new DatabaseSync(path.join(root, 'relationships.sqlite'));
  const woman = fixtureToken(root, secret, {sub: 'org-woman', gender: 'woman', verified: true});
  const man = fixtureToken(root, secret, {sub: 'org-man', gender: 'man', verified: true});
  const stranger = fixtureToken(root, secret, {sub: 'org-stranger', gender: 'man', verified: true});
  db.prepare(`INSERT INTO connections(id,initiator,recipient,status) VALUES
    ('archive-thread','org-woman','org-man','accepted'),
    ('pending-thread','org-woman','org-stranger','pending')`).run();
  const route = 'connections/archive-thread/';
  const initial = {favorite: false, archived: false, version: 0};

  async function call(endpoint, token, method = 'GET', body) {
    const response = await fetch(origin('web') + '/api/relationships/' + endpoint, {
      method,
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    return {status: response.status, data: await response.json()};
  }
  async function inbox(token, filter = 'inbox', before) {
    const query = new URLSearchParams({order: 'activity', filter});
    if (before) query.set('before', before);
    const {status, data} = await call('conversations?' + query, token);
    assert.equal(status, 200, JSON.stringify(data));
    return data;
  }
  async function update(token, body) {
    const result = await call(route + 'organization', token, 'PUT', body);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  }
  async function send(token, text, clientId) {
    const result = await call(route + 'messages', token, 'POST', {text, clientId});
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  }
  const thread = async (token, filter) => (await inbox(token, filter)).items.find(row => row.id === 'archive-thread');

  assert.deepEqual((await thread(woman)).organization, initial);
  assert.equal((await call(route + 'organization', null, 'PUT', initial)).status, 401);
  assert.equal((await call(route + 'organization', stranger, 'PUT', initial)).status, 404);
  assert.equal((await call('connections/pending-thread/organization', woman, 'PUT', initial)).status, 403);
  assert.equal((await call(route + 'organization', woman, 'PUT', {...initial, account: 'org-man'})).status, 400);
  assert.equal((await call('conversations?order=activity&filter=other', woman)).status, 400);
  assert.equal((await call('conversations?order=activity&before=0.0', woman)).status, 400);

  const favorite = {favorite: true, archived: false, version: 0};
  const concurrent = await Promise.all([
    call(route + 'organization', woman, 'PUT', favorite),
    call(route + 'organization', woman, 'PUT', favorite),
  ]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  assert.deepEqual((await thread(woman, 'favorites')).organization, {...favorite, version: 1});
  assert.deepEqual((await thread(man)).organization, initial);
  assert.equal((await inbox(man, 'favorites')).items.length, 0);

  const first = await send(woman, 'Fictional first hello', 'org-first');
  const archived = await update(man, {...initial, archived: true});
  assert.equal(archived.version, 1);
  assert.equal(await thread(man), undefined);
  assert.equal((await thread(man, 'archived')).unread, 1);
  assert.equal((await thread(man, 'unread')).unread, 1);
  const ownHistory = (await call(route + 'history', man)).data;
  assert.equal(ownHistory.messages[0].id, first.id);
  assert.deepEqual(ownHistory.connection.organization, archived);
  assert.equal((await call(route + 'history', woman)).data.connection.organization.archived, false);
  assert.equal((await call(route + 'read', man, 'POST', {through: first.sequence})).status, 200);
  assert.equal(await thread(man, 'unread'), undefined);
  assert.equal((await thread(man, 'archived')).unread, 0);

  await stop(relationships);
  relationships = await start('relationships');
  assert.deepEqual((await thread(man, 'archived')).organization, archived);
  const duplicate = await send(woman, 'Fictional first hello', 'org-first');
  assert.equal(duplicate.duplicate, true);
  assert.ok(await thread(man, 'archived'));
  await send(man, 'A fictional reply from the archived conversation', 'org-reply');
  assert.ok(await thread(man, 'archived'));
  const inbound = await send(woman, 'A fictional new reply brings the thread back', 'org-new-reply');
  const reopened = (await thread(man)).organization;
  assert.deepEqual(reopened, {favorite: false, archived: false, version: 2});
  assert.equal(await thread(man, 'archived'), undefined);
  assert.equal((await thread(man, 'unread')).unread, 1);
  assert.equal((await call(route + 'organization', man, 'PUT', archived)).status, 409);

  const stored = await update(man, {...reopened, favorite: true, archived: true});
  assert.deepEqual((await thread(man, 'favorites')).organization, stored);
  assert.equal((await thread(man, 'archived')).unread, 1);
  const restored = await update(man, {...stored, archived: false});
  assert.equal((await thread(man)).organization.version, restored.version);
  assert.equal((await thread(man)).unread, 1);
  assert.equal((await call(route + 'read', man, 'POST', {through: inbound.sequence})).status, 200);
  assert.equal((await thread(man)).unread, 0);

  // Media publication inserts a message through the same transaction as a text send.
  // Test each kind at the insertion boundary without needing a microphone or a real photo.
  for (const kind of ['voice', 'photo']) {
    const current = (await thread(man)).organization;
    await update(man, {...current, archived: true});
    const sequence = db.prepare("UPDATE message_counter SET value=value+1 WHERE name='global' RETURNING value").get().value;
    db.prepare('INSERT INTO messages(id,connection_id,sender,body,created_at,sequence,kind) VALUES(?,?,?,?,?,?,?)')
      .run('org-' + kind, 'archive-thread', 'org-woman', 'Fictional media receipt', new Date().toISOString(), sequence, kind);
    assert.equal((await thread(man)).organization.archived, false);
    assert.equal((await thread(man)).organization.favorite, true);
  }
  assert.equal((await call(route + 'block', woman, 'POST', {})).status, 200);
  assert.equal((await call(route + 'organization', man, 'PUT', restored)).status, 403);
  assert.equal((await thread(man, 'unread')), undefined);
  assert.equal((await thread(man)).lastMessage, null);
  assert.equal((await call(route + 'history', man)).status, 403);

  // An old conversation returns to the newest page when it has the latest activity.
  const oldAccepted = db.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES(?,'org-woman',?,'accepted')");
  for (let index = 0; index < 103; index++) oldAccepted.run('fixture-' + index, 'fictional-peer-' + index);
  const firstPage = await inbox(woman);
  assert.equal(firstPage.items.length, 100);
  assert.equal(firstPage.items[0].id, 'archive-thread');
  assert.ok(firstPage.nextCursor);
  const nextPage = await inbox(woman, 'inbox', firstPage.nextCursor);
  assert.equal(nextPage.items.length, 5);
  assert.equal(nextPage.nextCursor, null);
  assert.equal(new Set([...firstPage.items,...nextPage.items].map(row => row.id)).size, 105);
  const legacy = (await call('conversations', woman)).data;
  assert.equal(legacy.items.length, 100);
  assert.equal(legacy.nextCursor, undefined);
});

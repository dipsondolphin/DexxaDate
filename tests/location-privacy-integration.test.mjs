import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {approximateArea} from '../shared/location-grid.mjs';
import {digest} from '../services/auth-store.mjs';
import {privateExport} from '../services/privacy-export.mjs';

test('browser coordinates round down to an in-range area, including at both poles and the date line', () => {
  assert.deepEqual(approximateArea(6.5123, 3.3589), {latCell: 386, lonCell: 733});
  assert.deepEqual(approximateArea(-0.01, -0.01), {latCell: 359, lonCell: 719});
  assert.deepEqual(approximateArea(-90, -180), {latCell: 0, lonCell: 0});
  assert.deepEqual(approximateArea(90, 180), {latCell: 719, lonCell: 1439});
  assert.throws(() => approximateArea(NaN, 1), RangeError);
  assert.throws(() => approximateArea(1, 180.1), RangeError);
});

test('private area requires consent, expires, and cannot be restored by a stale save', {timeout: 30000}, async t => {
  const temp = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(temp, 'solace-location-'));
  const authDb = path.join(root, 'auth.sqlite');
  const children = [];
  let db;
  const ports = {gateway: 21910, auth: 21911, web: 21918};
  const origin = name => 'http://127.0.0.1:' + ports[name];
  const env = {
    ...process.env, TOKEN_SECRET: randomBytes(48).toString('hex'),
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    AUTH_EMAIL_MODE: 'local', IDENTITY_MODE: 'off',
    DB_PATH: authDb, AUTH_URL: origin('auth'), GATEWAY_URL: origin('gateway'), HOST: '127.0.0.1',
  };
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
    assert.match(path.basename(root), /^solace-location-[a-z0-9]+$/i);
    await rm(root, {recursive: true, force: true});
  });
  async function start(name) {
    const child = spawn(process.execPath, [name === 'web' ? 'server.mjs' : 'services/' + name + '.mjs'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: {...env, PORT: String(ports[name]), WEB_PORT: String(ports.web)},
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', value => { errors += value; });
    for (let i = 0; i < 120; i++) {
      try { if ((await fetch(origin(name) + (name === 'web' ? '/' : '/health'))).ok) return child; } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error(errors || name + ' did not start');
  }
  const auth = await start('auth');
  await start('gateway');
  await start('web');
  db = new DatabaseSync(authDb);

  async function call(token, method = 'GET', body, route = 'privacy/location') {
    const response = await fetch(origin('web') + '/api/auth/' + route, {
      method,
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    return {status: response.status, data: await response.json()};
  }
  const register = async email => {
    const registration = await call(null, 'POST', {email, password: 'Fictional-location-2026!', gender: 'woman', age: 30}, 'register');
    assert.equal(registration.status, 200);
    return registration.data.token;
  };
  const owner = await register('location-owner@example.test');
  const other = await register('location-outsider@example.test');
  const ownerClaims = JSON.parse(Buffer.from(owner.split('.')[0], 'base64url'));
  const account = ownerClaims.sub;
  const initial = await call(owner);
  assert.equal(initial.status, 200);
  assert.equal(initial.data.canSave, true);
  assert.equal(initial.data.area, null);
  assert.equal((await call(null)).status, 401);
  const area = approximateArea(6.5123, 3.3589);
  const consent = {version: 0, noticeVersion: initial.data.noticeVersion, consent: true, ...area};
  for (const malformed of [{...consent, consent: false}, {...consent, latitude: 6.5123},
    {...consent, latCell: 720}, {...consent, lonCell: -1}, {...consent, lonCell: 0.1}]) {
    assert.equal((await call(owner, 'PUT', malformed)).status, 400);
  }
  assert.equal((await call(owner, 'PUT', {...consent, noticeVersion: 'previous'})).status, 409);

  const saved = await call(owner, 'PUT', consent);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.version, 1);
  const savedAudit = db.prepare("SELECT created_at FROM auth_audit WHERE account=? AND event='location.area_saved'").get(account);
  const elapsed = Date.parse(savedAudit.created_at) - (saved.data.area.expiresAt - 86400000);
  assert.ok(elapsed >= 0 && elapsed < 1000);
  assert.deepEqual((await call(owner)).data, saved.data);
  const stored = db.prepare('SELECT area FROM location_privacy WHERE account=?').get(account);
  assert.ok(stored.area.length > 28);
  assert.equal(Buffer.from(stored.area).includes(Buffer.from(JSON.stringify(area))), false);
  assert.equal((await call(other)).data.area, null);
  assert.equal((await call(other, 'DELETE')).status, 200);
  assert.deepEqual((await call(owner)).data, saved.data);

  // A privacy-only session can review or remove the area but cannot save a new one.
  db.prepare("UPDATE sessions SET access_kind='privacy' WHERE token_hash=?").run(digest(ownerClaims.sid));
  assert.equal((await call(owner)).data.canSave, false);
  const draft = {...consent, version: 1};
  assert.equal((await call(owner, 'PUT', draft)).status, 403);
  assert.equal((await call(owner, 'DELETE')).data.area, null);
  db.prepare("UPDATE sessions SET access_kind='member' WHERE token_hash=?").run(digest(ownerClaims.sid));
  assert.equal((await call(owner, 'PUT', draft)).status, 409);
  const exported = privateExport(db, 'auth', account);
  const activity = exported.datasets.securityActivity.filter(event => event.event.startsWith('location.'));
  assert.deepEqual(activity.map(({event, reference}) => ({event, reference})), [
    {event: 'location.area_saved', reference: consent.noticeVersion},
    {event: 'location.area_removed', reference: consent.noticeVersion},
  ]);
  assert.doesNotMatch(JSON.stringify(exported), /"latCell"|"lonCell"/);

  const current = (await call(owner)).data;
  const renewed = await call(owner, 'PUT', {...consent, version: current.version});
  assert.equal(renewed.status, 200);
  db.prepare('UPDATE location_privacy SET expires_at=? WHERE account=?').run(Date.now() - 1, account);
  assert.equal((await call(owner)).data.area, null);
  await stop(auth);
  await start('auth');
  const expired = db.prepare('SELECT area, expires_at FROM location_privacy WHERE account=?').get(account);
  assert.equal(expired.area, null);
  assert.equal(expired.expires_at, null);
  assert.equal((await call(owner)).data.version, renewed.data.version);
  assert.equal((await call(owner, 'POST', {}, 'logout')).status, 200);
  assert.equal((await call(owner)).status, 401);
});

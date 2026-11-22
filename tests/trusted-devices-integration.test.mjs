import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {hotp} from '../services/mfa-crypto.mjs';
import {forwardDeviceCookie} from '../services/device-cookie.mjs';
import {exportQueries, privateExport} from '../services/privacy-export.mjs';
import {validSnapshotSummary} from '../services/export-snapshot.mjs';

test('remembered browsers require fresh MFA, preserve ordinary sign-in, and revoke linked sessions', {timeout: 60000}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'solace-trusted-devices-'));
  const secret = randomBytes(48).toString('hex');
  const key = randomBytes(32).toString('hex');
  const ports = {gateway: 21900, auth: 21901, relationships: 21902, web: 21908};
  const children = [];
  const origin = name => 'http://127.0.0.1:' + ports[name];
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await done;
  }
  let db;
  t.after(async () => {
    db?.close();
    await Promise.all(children.map(stop));
    assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep + 'solace-trusted-devices-'));
    await rm(root, {recursive: true, force: true});
  });
  async function start(name) {
    const child = spawn(process.execPath, [name === 'web' ? 'server.mjs' : 'services/' + name + '.mjs'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env, TOKEN_SECRET: secret, MFA_ENCRYPTION_KEY: key, AUTH_EMAIL_MODE: 'local',
        PORT: String(ports[name]), WEB_PORT: String(ports.web), HOST: '127.0.0.1',
        DB_PATH: path.join(root, name + '.sqlite'), AUTH_URL: origin('auth'),
        RELATIONSHIP_URL: origin('relationships'), GATEWAY_URL: origin('gateway'),
        IDENTITY_MODE: 'off', CALLS_MODE: 'off',
      },
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', chunk => {errors += chunk;});
    for (let attempt = 0; attempt < 180; attempt++) {
      try {if ((await fetch(origin(name) + (name === 'web' ? '/' : '/health'))).ok) return child;} catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error(errors || name + ' did not start');
  }
  let auth = await start('auth');
  for (const name of ['relationships', 'gateway', 'web']) await start(name);
  db = new DatabaseSync(path.join(root, 'auth.sqlite'));

  async function call(route, {token, method = 'GET', body, cookie} = {}) {
    const response = await fetch(origin('web') + '/api/' + route, {
      method,
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}), ...(cookie ? {Cookie: cookie} : {})},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.match(response.headers.get('cache-control') || '', /no-store/);
    return {status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')};
  }
  const post = (route, body, token, cookie) => call(route, {method: 'POST', body, token, cookie});
  const registration = {email: 'trusted-device@example.test', password: 'Fictional-device-QA-2026!', age: 30, gender: 'woman'};
  const owner = (await post('auth/register', registration)).data.token;
  const outsider = (await post('auth/register', {...registration, email: 'unrelated-device@example.test'})).data.token;
  const account = JSON.parse(Buffer.from(owner.split('.')[0], 'base64url')).sub;
  const setup = (await post('auth/mfa/setup', {password: registration.password}, owner)).data;
  const code = () => hotp(setup.secret, Math.floor(Date.now() / 30000));
  const allowNextCode = () => db.prepare('UPDATE mfa_factors SET last_step=-1 WHERE account=?').run(account);
  const enrollment = () => ({label: 'My private browser', password: registration.password, code: code(), consent: true});
  assert.equal((await call('auth/devices', {token: owner})).data.canRemember, false);
  assert.equal((await post('auth/devices', enrollment(), owner)).status, 403);

  const enabled = await post('auth/mfa/enable', {password: registration.password, code: code()}, owner);
  assert.equal(enabled.status, 200);
  const current = enabled.data.session.token;
  assert.equal((await post('auth/devices', {...enrollment(), consent: false}, current)).status, 400);
  assert.equal((await post('auth/devices', {...enrollment(), password: 'Incorrect-password-2026!'}, current)).status, 403);
  // Use the current consumed step even if the test crosses a time boundary.
  const consumedStep = db.prepare('SELECT last_step FROM mfa_factors WHERE account=?').get(account).last_step;
  assert.equal((await post('auth/devices', {...enrollment(), code: hotp(setup.secret, consumedStep)}, current)).status, 403);
  allowNextCode();
  const issued = await post('auth/devices', enrollment(), current);
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  assert.match(issued.cookie, /^__Host-solace-device=[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/; Secure; HttpOnly; SameSite=Strict$/);
  const marker = issued.cookie.split(';')[0];
  const raw = marker.split('=')[1];
  assert.ok(!JSON.stringify(issued.data).includes(raw));
  const stored = db.prepare('SELECT token_hash FROM trusted_devices WHERE id=?').get(issued.data.id);
  assert.match(stored.token_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(stored.token_hash, raw);
  assert.deepEqual(forwardDeviceCookie('/login', 'POST', 'unrelated=secret; ' + marker), {Cookie: marker});
  assert.deepEqual(forwardDeviceCookie('/login', 'POST', marker + '; ' + marker), {});
  assert.deepEqual(forwardDeviceCookie('/sessions', 'GET', marker), {});

  const recognized = (await call('auth/devices', {token: current, cookie: marker})).data;
  assert.equal(recognized.rememberedHere, true);
  assert.equal(recognized.items[0].active_sessions, 1);
  assert.equal((await call('auth/devices', {cookie: marker})).status, 401);
  assert.deepEqual((await call('auth/devices', {token: outsider, cookie: marker})).data.items, []);
  assert.equal((await call('auth/devices/' + issued.data.id, {token: outsider, method: 'DELETE', cookie: marker})).status, 404);
  const exported = privateExport(db, 'auth', account).datasets;
  assert.equal(exported.rememberedBrowsers[0].label, enrollment().label);
  assert.ok(!JSON.stringify(exported).includes(stored.token_hash));
  const beforeUpgrade = Object.fromEntries(Object.keys(exportQueries.auth).filter(name => name !== 'rememberedBrowsers').map(name => [name, 0]));
  const expiresAt = Date.now() + 60000;
  const manifest = {account, job: 'fixture', service: 'auth', expiresAt, snapshotAt: new Date().toISOString(), pages: 0, bytes: 0, records: 0, datasets: beforeUpgrade};
  assert.ok(validSnapshotSummary(manifest, account, 'fixture', 'auth', expiresAt));

  async function login(cookie, overrideCode) {
    const started = await post('auth/login', registration, undefined, cookie);
    assert.equal(started.status, 200);
    assert.equal(started.data.mfaRequired, true);
    assert.equal(started.data.token, undefined);
    assert.equal(started.data.deviceRecognition, undefined);
    allowNextCode();
    return post('auth/login/mfa', {challenge: started.data.challenge, code: overrideCode ?? code()}, undefined, cookie);
  }
  // The same marker continues to work after auth restarts and still requires MFA.
  await stop(auth);
  auth = await start('auth');
  const recognizedLogin = await login(marker);
  assert.equal(recognizedLogin.status, 200);
  assert.equal(recognizedLogin.data.deviceRecognition, 'recognized');
  const remote = recognizedLogin.data.token;
  const unknown = await login();
  assert.equal(unknown.data.deviceRecognition, 'unrecognized');
  const independent = unknown.data.token;
  const recovery = await login(marker, enabled.data.recoveryCodes[0]);
  assert.equal(recovery.status, 200);
  assert.equal((await call('auth/devices', {token: recovery.data.token, cookie: marker})).data.canRemember, false);
  assert.equal((await post('auth/devices', enrollment(), recovery.data.token, marker)).status, 403);
  const labels = (await call('auth/sessions', {token: independent})).data;
  assert.equal(labels.filter(row => row.remembered_browser === enrollment().label).length, 3);
  const activity = (await call('auth/security-events', {token: independent})).data;
  assert.ok(activity.some(item => item.event === 'device.unrecognized_sign_in'));
  assert.ok(activity.some(item => item.event === 'device.recognized_sign_in'));

  const removed = await call('auth/devices/' + issued.data.id, {token: independent, method: 'DELETE'});
  assert.deepEqual(removed.data, {status: 'forgotten', revoked: 3, current: false});
  assert.equal(removed.cookie, null);
  for (const token of [current, remote, recovery.data.token]) {
    assert.equal((await call('relationships/connections', {token})).status, 401);
  }
  assert.equal((await call('relationships/connections', {token: independent})).status, 200);
  assert.deepEqual((await call('auth/devices', {token: independent, cookie: marker})).data.items, []);

  allowNextCode();
  const again = await post('auth/devices', enrollment(), independent);
  assert.equal(again.status, 200);
  const againMarker = again.cookie.split(';')[0];
  const currentRemoval = await call('auth/devices/' + again.data.id, {token: independent, method: 'DELETE', cookie: againMarker});
  assert.equal(currentRemoval.data.current, true);
  assert.match(currentRemoval.cookie, /Max-Age=0/);
  assert.equal((await call('relationships/connections', {token: independent})).status, 401);

  const fresh = (await login()).data.token;
  allowNextCode();
  const third = await post('auth/devices', enrollment(), fresh);
  assert.equal(third.status, 200);
  const thirdMarker = third.cookie.split(';')[0];
  db.prepare('UPDATE trusted_devices SET expires_at=0 WHERE id=?').run(third.data.id);
  assert.equal((await login(thirdMarker)).data.deviceRecognition, undefined);
  db.prepare('UPDATE trusted_devices SET expires_at=? WHERE id=?').run(Math.floor(Date.now() / 1000) + 600, third.data.id);
  assert.equal((await post('auth/logout-all', {password: registration.password}, fresh)).status, 200);
  const afterReset = await login(thirdMarker);
  assert.equal(afterReset.data.deviceRecognition, undefined);
  assert.deepEqual((await call('auth/devices', {token: afterReset.data.token, cookie: thirdMarker})).data.items, []);
});

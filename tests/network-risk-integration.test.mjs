import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {digest} from '../services/auth-store.mjs';
import {approximateArea} from '../shared/location-grid.mjs';
import {fixtureToken} from './identity-fixture.mjs';

test('network findings require scoped consent and support independent, versioned review', {timeout: 60000}, async t => {
  const temp = path.resolve(tmpdir());
  const root = await mkdtemp(path.join(temp, 'solace-network-review-'));
  const secret = randomBytes(48).toString('hex');
  const ports = {auth: 21921, relationships: 21922, gateway: 21920, web: 21928};
  const origin = name => 'http://127.0.0.1:' + ports[name];
  const children = [];
  const databases = [];

  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  }
  t.after(async () => {
    databases.forEach(db => db.close());
    await Promise.all(children.map(stop));
    assert.equal(path.dirname(path.resolve(root)), temp);
    assert.match(path.basename(root), /^solace-network-review-[a-z0-9]+$/i);
    await rm(root, {recursive: true, force: true});
  });

  const key = randomBytes(32).toString('hex');
  const edgeSecret = randomBytes(36).toString('base64url');
  const dataPath = path.join(root, 'network-risk.json');
  // A public-range IP is classified against a fictional local fixture without an outbound request.
  const edgeAddress = '1.1.1.1';
  await writeFile(dataPath, JSON.stringify({expiresAt: new Date(Date.now() + 3600000).toISOString(),
    ranges: [{cidr: edgeAddress + '/32', flags: ['proxy'], estimate: null}]}));
  async function start(name) {
    const child = spawn(process.execPath, [name === 'web' ? 'server.mjs' : 'services/' + name + '.mjs'], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
      env: {...process.env, TOKEN_SECRET: secret, MFA_ENCRYPTION_KEY: key, PORT: String(ports[name]),
        WEB_PORT: String(ports.web), HOST: '127.0.0.1', DB_PATH: path.join(root, name + '.sqlite'),
        AUTH_URL: origin('auth'), RELATIONSHIP_URL: origin('relationships'), GATEWAY_URL: origin('gateway'),
        IDENTITY_MODE: 'off', CALLS_MODE: 'off', AUTH_EMAIL_MODE: 'local',
        NETWORK_RISK_DATA_FILE: dataPath, NETWORK_RISK_EDGE_IP: '127.0.0.1', NETWORK_RISK_EDGE_SECRET: edgeSecret},
    });
    children.push(child);
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    for (let i = 0; i < 160; i++) {
      try {
        if ((await fetch(origin(name) + (name === 'web' ? '/' : '/health'))).ok) return child;
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error(errors || name + ' did not start');
  }
  let authService = await start('auth');
  for (const name of ['relationships', 'gateway', 'web']) await start(name);
  const auth = new DatabaseSync(path.join(root, 'auth.sqlite'));
  const relationships = new DatabaseSync(path.join(root, 'relationships.sqlite'));
  databases.push(auth, relationships);

  const createActor = (sub, role, mfa = false) => {
    const token = fixtureToken(root, secret, {sub, mfa});
    if (role) relationships.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(sub, role, new Date().toISOString());
    return token;
  };
  const member = createActor('network-member');
  const owner = createActor('network-owner', 'admin', true);
  const secondSession = fixtureToken(root, secret, {sub: 'network-owner', mfa: true});
  const admin = createActor('network-admin', 'global_admin', true);
  const security = createActor('network-security', 'security', true);
  const support = createActor('network-support', 'support', true);
  const passwordOnly = createActor('network-password-only', 'admin');
  const ownerClaims = JSON.parse(Buffer.from(owner.split('.')[0], 'base64url'));
  const location = 'privacy/location';
  const queue = 'staff/network-risk';

  async function call(route, token, {method = 'GET', body, observation, service = 'web', headers = {}} = {}) {
    const prefix = service === 'auth' ? '/' : '/api/auth/';
    const response = await fetch(origin(service) + prefix + route, {
      method,
      headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}),
        ...(observation ? {'X-Solace-Network-Observation': observation} : {}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    return {status: response.status, data: await response.json()};
  }
  async function list(token = admin, suffix = '') {
    const result = await call(queue + suffix, token);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data.items;
  }
  const coarseArea = approximateArea(6.5123, 3.3589);
  async function prepareSave(changes = {}) {
    const {status, data} = await call(location, owner);
    assert.equal(status, 200);
    assert.equal(data.noticeVersion, 'location-area-v2');
    return {version: data.version, noticeVersion: data.noticeVersion, consent: true, ...coarseArea, ...changes};
  }

  const distant = {latitude: 48.8566, longitude: 2.3522, radiusKm: 100};
  function observationFor(body, overrides = {}) {
    return fixtureToken(root, secret, {
      scope: 'network-observation', sub: ownerClaims.sub, sessionDigest: digest(ownerClaims.sid),
      bodyDigest: digest(JSON.stringify(body)), exp: Math.floor(Date.now() / 1000) + 15,
      network: {flags: ['vpn', 'proxy', 'tor'], estimate: distant}, ...overrides,
    });
  }
  async function save(body, observation, service = 'auth', token = owner) {
    const result = await call(location, token, {method: 'PUT', body, observation, service});
    assert.equal(result.status, 200, JSON.stringify(result.data));
    return result.data;
  }
  const assertEmpty = async () => assert.deepEqual(await list(), []);
  for (const token of [member, support, passwordOnly]) assert.equal((await call(queue, token)).status, 403);
  assert.equal((await call(queue, null)).status, 401);
  assert.equal((await call(queue + '?before=bad', admin)).status, 400);

  const old = await prepareSave({noticeVersion: 'location-area-v1'});
  assert.equal((await save(old, observationFor(old))).noticeVersion, 'location-area-v2');
  const legacyWithRisk = await prepareSave({noticeVersion: 'location-area-v1', networkReview: true});
  assert.equal((await call(location, owner, {method: 'PUT', body: legacyWithRisk,
    observation: observationFor(legacyWithRisk), service: 'auth'})).status, 409);
  await assertEmpty();
  const withoutConsent = await prepareSave({networkReview: false});
  await save(withoutConsent, observationFor(withoutConsent));
  await assertEmpty();

  const enabled = {networkReview: true};
  const invalidTokens = [
    () => 'not-a-signed-observation',
    body => observationFor(body, {sub: 'network-member'}),
    body => observationFor(body, {scope: 'session-check'}),
    body => observationFor(body, {exp: Math.floor(Date.now() / 1000) - 1}),
    body => observationFor(body, {exp: Math.floor(Date.now() / 1000) + 600}),
    body => observationFor(body, {bodyDigest: digest(JSON.stringify({...body, latCell: body.latCell - 1}))}),
    body => observationFor(body, {network: {flags: ['other'], estimate: distant}}),
  ];
  for (const invalid of invalidTokens) {
    const body = await prepareSave(enabled);
    await save(body, invalid(body));
    await assertEmpty();
  }
  const crossSession = await prepareSave(enabled);
  await save(crossSession, observationFor(crossSession), 'auth', secondSession);
  await assertEmpty();

  const spoofHeaders = {'X-Solace-Edge-Client-IP': edgeAddress};
  for (const service of ['gateway', 'web']) {
    const spoof = await prepareSave(enabled);
    const response = await call(location, owner, {method: 'PUT', body: spoof,
      observation: observationFor(spoof), service, headers: spoofHeaders});
    assert.equal(response.status, 200);
    await assertEmpty();
  }

  const fromEdge = await prepareSave(enabled);
  const edgeResponse = await call(location, owner, {method: 'PUT', body: fromEdge, service: 'gateway',
    headers: {...spoofHeaders, 'X-Solace-Edge-Proof': edgeSecret}});
  assert.equal(edgeResponse.status, 200);
  assert.deepEqual((await list()).map(row => row.signal), ['network-proxy']);

  const withinUncertainty = await prepareSave(enabled);
  await save(withinUncertainty, observationFor(withinUncertainty, {
    network: {flags: [], estimate: {latitude: 11, longitude: 3.35, radiusKm: 100}},
  }));
  await assertEmpty();

  const allowed = await prepareSave(enabled);
  await save(allowed, observationFor(allowed));
  assert.deepEqual((await list(security)).map(row => row.signal).sort(),
    ['network-proxy', 'network-tor', 'network-vpn']);
  const mismatch = await prepareSave(enabled);
  await save(mismatch, observationFor(mismatch, {network: {flags: [], estimate: distant}}));
  const signals = await list(security);
  assert.deepEqual(signals.map(row => row.signal), ['location-mismatch']);
  assert.ok(signals.every(row => row.subject === 'network-owner'));
  assert.ok(signals.every(row => row.status === 'new'));
  const privateKeys = /"(?:ip|address|latitude|longitude|latCell|lonCell|radiusKm|estimate|flags|sessionDigest|bodyDigest|noticeVersion)"\s*:/;
  assert.doesNotMatch(JSON.stringify(signals), privateKeys);
  assert.deepEqual(await list(owner), []);
  const selected = queue + '/' + signals.find(signal => signal.signal === 'location-mismatch').reference;
  assert.equal((await call(selected, owner)).status, 404);
  assert.equal((await call(selected + '/evidence', admin)).status, 404);
  const detail = (await call(selected, admin)).data;
  assert.doesNotMatch(JSON.stringify(detail), privateKeys);
  assert.equal(detail.distinctReporters, null);
  const disposition = {status: 'escalated', version: detail.version, sourceVersion: detail.sourceVersion,
    note: 'Reviewed the estimate and requested corroboration.'};
  const stale = await call(selected, admin, {method: 'PATCH', body: {...disposition, sourceVersion: detail.sourceVersion + 1}});
  assert.equal(stale.status, 409);
  const decisions = await Promise.all([admin, security].map(token => call(selected, token, {method: 'PATCH', body: disposition})));
  assert.deepEqual(decisions.map(result => result.status).sort(), [200, 409]);
  const decided = (await call(selected, admin)).data;
  assert.equal(decided.history.length, 1);
  assert.equal(decided.history[0].note, disposition.note);
  assert.deepEqual((await list(admin, '?status=escalated')).map(row => row.reference), [detail.reference]);
  assert.equal(auth.prepare('SELECT count(*) AS n FROM moderation_cases').get().n, 0);
  assert.ok(auth.prepare("SELECT count(*) AS n FROM network_risk_audit WHERE reference=? AND event='fraud.signal_viewed'").get(detail.reference).n > 0);
  assert.ok(auth.prepare("SELECT count(*) AS n FROM auth_audit WHERE account=? AND event='location.network_review_allowed' AND reference='location-area-v2'").get(ownerClaims.sub).n > 0);
  assert.equal((await call(location, owner)).status, 200);

  auth.prepare("UPDATE sessions SET access_kind='privacy' WHERE token_hash=?").run(digest(ownerClaims.sid));
  assert.equal((await call(location, owner, {method: 'DELETE'})).status, 200);
  assert.equal((await call(selected, admin)).status, 404);
  await assertEmpty();
  assert.equal(auth.prepare('SELECT count(*) AS n FROM network_risk_signals WHERE account=?').get(ownerClaims.sub).n, 0);
  assert.equal(auth.prepare('SELECT count(*) AS n FROM fraud_reviews WHERE reference=?').get(detail.reference).n, 0);
  assert.equal(auth.prepare('SELECT count(*) AS n FROM network_risk_audit WHERE reference=?').get(detail.reference).n, 0);
  auth.prepare("UPDATE sessions SET access_kind='member' WHERE token_hash=?").run(digest(ownerClaims.sid));
  assert.equal((await call(location, owner, {method: 'PUT', body: mismatch,
    observation: observationFor(mismatch), service: 'auth'})).status, 409);
  await assertEmpty();

  const fresh = await prepareSave(enabled);
  await save(fresh, observationFor(fresh));
  assert.ok((await list()).length > 0);
  const replacement = await prepareSave({networkReview: false});
  await save(replacement, observationFor(replacement));
  await assertEmpty();
  assert.equal((await call(location, owner)).data.area.latCell, coarseArea.latCell);

  const expiring = await prepareSave(enabled);
  await save(expiring, observationFor(expiring));
  const [expiringSignal] = await list();
  assert.ok(expiringSignal);
  const expiryDecision = {status: 'closed', version: expiringSignal.version, sourceVersion: expiringSignal.sourceVersion,
    note: 'Closed during the fictional expiry test.'};
  const expiringRoute = queue + '/' + expiringSignal.reference;
  assert.equal((await call(expiringRoute, admin, {method: 'PATCH', body: expiryDecision})).status, 200);
  auth.prepare('UPDATE location_privacy SET expires_at=? WHERE account=?').run(Date.now() - 1, ownerClaims.sub);
  await assertEmpty();
  assert.equal((await call(expiringRoute, admin)).status, 404);
  await stop(authService);
  authService = await start('auth');
  assert.equal(auth.prepare('SELECT count(*) AS n FROM network_risk_signals WHERE account=?').get(ownerClaims.sub).n, 0);
  assert.equal(auth.prepare('SELECT count(*) AS n FROM fraud_reviews WHERE reference=?').get(expiringSignal.reference).n, 0);
  assert.equal(auth.prepare('SELECT count(*) AS n FROM network_risk_audit WHERE reference=?').get(expiringSignal.reference).n, 0);
});

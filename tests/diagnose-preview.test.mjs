import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {diagnosePreview} from '../scripts/diagnose-preview.mjs';

const now = Date.parse('2026-11-13T12:00:00.000Z');
const iso = value => new Date(value).toISOString();
const namesByPort = ['gateway', 'auth', 'relationships', 'profiles', 'referrals', 'membership', 'global', 'hospitality'];
const html = '<!DOCTYPE html><script type="module" src="/assets/index-ABC.js"></script><div id="root"></div>';
const forbidden = 'sample-secret-DO-NOT-PRINT';

function healthyFetch(url, options) {
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  const {port, pathname} = new URL(url);
  if (port === '4173' && pathname === '/') {
    return new Response(html, {headers: {'content-type': 'text/html'}});
  }
  if (port === '4173' && pathname === '/assets/index-ABC.js') {
    assert.equal(options.method, 'HEAD');
    return new Response(null, {headers: {'content-type': 'text/javascript; charset=utf-8'}});
  }
  if (port === '4173' && pathname === '/api/auth/email/capabilities') {
    return Response.json({mode: 'disabled', ready: false, forbidden});
  }
  assert.equal(pathname, '/health');
  return Response.json({status: 'ok', service: namesByPort[Number(port) - 4100], forbidden});
}

async function fixture(t) {
  const base = path.resolve(tmpdir());
  const dataDir = await mkdtemp(path.join(base, 'solace-preview-diagnose-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(dataDir)), base);
    assert.match(path.basename(dataDir), /^solace-preview-diagnose-[a-z0-9]+$/i);
    await rm(dataDir, {recursive: true, force: true});
  });
  function store(name, entries) {
    const db = new DatabaseSync(path.join(dataDir, name + '.sqlite'));
    try {
      for (const [table, timestamp] of Object.entries(entries)) {
        db.exec(`CREATE TABLE ${table}(id INTEGER PRIMARY KEY, last_seen_at)`);
        if (timestamp !== undefined) db.prepare(`INSERT INTO ${table} VALUES(1, ?)`).run(timestamp);
      }
      db.exec('CREATE TABLE private_fixture(email TEXT)');
      db.prepare('INSERT INTO private_fixture VALUES (?)').run(forbidden);
    } finally {
      db.close();
    }
  }
  const recent = iso(now - 2000);
  const ready = () => {
    store('auth', {
      privacy_worker_health: recent, privacy_export_worker_health: recent, identity_worker_health: recent,
    });
    store('profiles', {profile_video_worker_health: recent});
    store('membership', {billing_worker_health: recent});
    store('relationships', {notification_worker_health: now - 4000});
  };
  return {dataDir, ready, store};
}

test('diagnostic checks all services, built web entry, web proxy chain and six worker heartbeats', async t => {
  const {dataDir, ready} = await fixture(t);
  ready();
  let requests = 0;
  const report = await diagnosePreview({
    dataDir, now: () => now, fetcher: (...args) => { requests++; return healthyFetch(...args); },
  });
  assert.equal(report.ok, true);
  assert.equal(requests, 11);
  assert.deepEqual(report.services.map(row => row.name), [...namesByPort, 'web', 'web-to-auth']);
  assert.equal(report.workers.length, 6);
  assert.equal(report.workers.find(row => row.name === 'notification').ageSeconds, 4);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(forbidden));
});

test('diagnostic distinguishes unhealthy, missing, invalid and future heartbeats without creating stores', async t => {
  const {dataDir, store} = await fixture(t);
  store('auth', {
    privacy_worker_health: iso(now - 61000), privacy_export_worker_health: undefined,
    identity_worker_health: iso(now + 6000),
  });
  store('relationships', {notification_worker_health: '1710511245000'});
  store('profiles', {});
  const filesBefore = await readdir(dataDir);
  const report = await diagnosePreview({
    dataDir, now: () => now, fetcher: (url, options) => {
      if (url.endsWith('4104/health')) throw new Error(forbidden);
      if (url.endsWith('4106/health')) return Response.json({status: 'ok', service: 'wrong'});
      if (url.endsWith('/assets/index-ABC.js')) return new Response(null, {status: 404});
      return healthyFetch(url, options);
    },
  });
  assert.equal(report.ok, false);
  assert.deepEqual(Object.fromEntries(report.workers.map(row => [row.name, row.status])), {
    erasure: 'stale', export: 'missing-heartbeat', identity: 'future-heartbeat', video: 'unreadable-heartbeat',
    billing: 'missing-store', notification: 'invalid-heartbeat',
  });
  assert.equal(report.services.find(row => row.name === 'referrals').status, 'unreachable');
  assert.equal(report.services.find(row => row.name === 'global').status, 'invalid-response');
  assert.equal(report.services.find(row => row.name === 'web').status, 'missing-web-entry');
  assert.deepEqual(await readdir(dataDir), filesBefore);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(forbidden));
});

test('diagnostic limits status response bytes and rejects web entry URLs outside the preview', async t => {
  const {dataDir, ready} = await fixture(t);
  ready();
  let unsafe = false;
  const report = await diagnosePreview({
    dataDir, now: () => now, fetcher: (url, options) => {
      if (url === 'http://127.0.0.1:4173/') {
        return new Response('<script src="https://example.invalid/asset.js"></script><div id="root"></div>', {
          headers: {'content-type': 'text/html'},
        });
      }
      if (!url.startsWith('http://127.0.0.1:')) unsafe = true;
      if (url.endsWith('4100/health')) return Response.json({padding: 'a'.repeat(5000)});
      return healthyFetch(url, options);
    },
  });
  assert.equal(report.ok, false);
  assert.equal(unsafe, false);
  assert.equal(report.services.find(row => row.name === 'gateway').status, 'invalid-response');
  assert.equal(report.services.find(row => row.name === 'web').status, 'invalid-web-shell');
});

test('CLI help succeeds and an unsupported flag exits with usage status', () => {
  const cli = args => spawnSync(process.execPath, ['scripts/diagnose-preview.mjs', ...args], {encoding: 'utf8'});
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  const invalid = cli(['--json', '--unexpected']);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Usage:/);
});

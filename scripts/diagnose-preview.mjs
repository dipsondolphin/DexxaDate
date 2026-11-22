import {lstatSync} from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath, pathToFileURL} from 'node:url';

const previewOrigin = 'http://127.0.0.1:4173';
const localData = fileURLToPath(new URL('../.local/', import.meta.url));
const services = {
  gateway: 4100,
  auth: 4101,
  relationships: 4102,
  profiles: 4103,
  referrals: 4104,
  membership: 4105,
  global: 4106,
  hospitality: 4107,
};
const workers = {
  auth: [
    {name: 'erasure', table: 'privacy_worker_health', maxAgeSeconds: 60},
    {name: 'export', table: 'privacy_export_worker_health', maxAgeSeconds: 60},
    {name: 'identity', table: 'identity_worker_health', maxAgeSeconds: 60},
  ],
  profiles: [{name: 'video', table: 'profile_video_worker_health', maxAgeSeconds: 180}],
  membership: [{name: 'billing', table: 'billing_worker_health', maxAgeSeconds: 90}],
  relationships: [{name: 'notification', table: 'notification_worker_health', maxAgeSeconds: 90}],
};

async function readLimited(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error();
      chunks.push(value);
    }
    return Buffer.concat(chunks, bytes).toString('utf8');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function heartbeatStatus(value, maxAgeSeconds, now) {
  if (value === undefined) return {status: 'missing-heartbeat'};
  let stamp = typeof value === 'number' && Number.isSafeInteger(value) ? value : NaN;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && new Date(parsed).toISOString() === value) stamp = parsed;
  }
  if (!Number.isFinite(stamp) || stamp <= 0) return {status: 'invalid-heartbeat'};
  const age = now - stamp;
  if (age < -5000) return {status: 'future-heartbeat'};
  const ageSeconds = Math.max(0, Math.floor(age / 1000));
  return {status: age > maxAgeSeconds * 1000 ? 'stale' : 'ok', ageSeconds};
}

function workerChecks(dataDir, now) {
  return Object.entries(workers).flatMap(([service, definitions]) => {
    const dbPath = path.join(dataDir, service + '.sqlite');
    const result = (definition, details) => ({
      name: definition.name, maxAgeSeconds: definition.maxAgeSeconds, ...details,
    });
    let db;
    try {
      if (!lstatSync(dbPath).isFile()) throw new Error('unsupported_store');
      db = new DatabaseSync(dbPath, {readOnly: true, timeout: 200});
      return definitions.map(definition => {
        try {
          const row = db.prepare(`SELECT last_seen_at FROM ${definition.table} WHERE id=1`).get();
          return result(definition, heartbeatStatus(row?.last_seen_at, definition.maxAgeSeconds, now()));
        } catch {
          return result(definition, {status: 'unreadable-heartbeat'});
        }
      });
    } catch (error) {
      return definitions.map(definition => result(definition, {
        status: error?.code === 'ENOENT' ? 'missing-store' : 'unreadable-store',
      }));
    } finally {
      db?.close();
    }
  });
}

export async function diagnosePreview({fetcher = fetch, dataDir = localData, now = Date.now, timeoutMs = 1800} = {}) {
  const request = (url, options = {}) => fetcher(url, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  });

  async function serviceCheck(name, url, predicate) {
    try {
      const response = await request(url);
      if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) {
        await response.body?.cancel();
        return {name, status: 'invalid-response'};
      }
      let value;
      try { value = JSON.parse(await readLimited(response, 4096)); } catch {}
      return {name, status: predicate(value) ? 'ok' : 'invalid-response'};
    } catch {
      return {name, status: 'unreachable'};
    }
  }

  async function webCheck() {
    const name = 'web';
    try {
      const index = await request(previewOrigin + '/');
      if (!index.ok || !index.headers.get('content-type')?.startsWith('text/html')) {
        await index.body?.cancel();
        return {name, status: 'invalid-response'};
      }
      const html = await readLimited(index, 64 * 1024);
      const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/[a-zA-Z0-9_-]+\.js)"/)?.[1];
      if (!html.includes('<div id="root">') || !entry) return {name, status: 'invalid-web-shell'};
      const asset = await request(previewOrigin + entry, {method: 'HEAD'});
      const contentType = asset.headers.get('content-type') ?? '';
      await asset.body?.cancel();
      return {
        name,
        status: asset.ok && /^(?:application|text)\/javascript(?:;|$)/i.test(contentType)
          ? 'ok' : 'missing-web-entry',
      };
    } catch {
      return {name, status: 'unreachable'};
    }
  }

  const networkChecks = [
    ...Object.entries(services).map(([name, port]) =>
      serviceCheck(name, `http://127.0.0.1:${port}/health`, value => value?.status === 'ok' && value.service === name)),
    webCheck(),
    serviceCheck('web-to-auth', previewOrigin + '/api/auth/email/capabilities',
      value => typeof value?.ready === 'boolean' && ['disabled', 'local', 'resend'].includes(value.mode)),
  ];
  const workerResults = workerChecks(dataDir, now);
  const serviceResults = await Promise.all(networkChecks);
  const ok = [...serviceResults, ...workerResults].every(result => result.status === 'ok');
  return {ok, services: serviceResults, workers: workerResults};
}

function printReport(report) {
  console.log(report.ok ? 'Local preview healthy' : 'Local preview needs attention');
  for (const [label, rows] of [['Service', report.services], ['Worker', report.workers]]) {
    for (const {name, status, ageSeconds, maxAgeSeconds} of rows) {
      const age = ageSeconds === undefined ? '' : ` (${ageSeconds}s since heartbeat; limit ${maxAgeSeconds}s)`;
      console.log(`${label} ${name}  ${status}${age}`);
    }
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node scripts/diagnose-preview.mjs [--json]');
    return 0;
  }
  if (args.length > 1 || args.length === 1 && args[0] !== '--json') {
    console.error('Usage: node scripts/diagnose-preview.mjs [--json]');
    return 2;
  }
  const report = await diagnosePreview();
  if (args.includes('--json')) console.log(JSON.stringify(report));
  else printReport(report);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch {
    console.error('Local preview diagnosis could not finish.');
    process.exitCode = 1;
  }
}

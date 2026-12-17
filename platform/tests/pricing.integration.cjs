const http = require('node:http');
const { createHmac, randomUUID, randomBytes } = require('node:crypto');

if (!process.env.PRICING_TEST_DATABASE_URL) {
  throw new Error('Set PRICING_TEST_DATABASE_URL to a disposable PostgreSQL database with Phase 1 deployed and seeded');
}
process.env.DATABASE_URL = process.env.PRICING_TEST_DATABASE_URL;
process.env.TOKEN_SECRET = randomBytes(48).toString('hex');

const { PrismaClient } = require('@prisma/client');
const { createApp } = require('../dist/main');
const db = new PrismaClient();
const admin = randomUUID();
const member = randomUUID();
const sessions = new Map();
const createToken = (sub, mfaMethod) => {
  const token = randomBytes(32).toString('hex');
  sessions.set(token, { sub, mfaEnabled: true, mfaMethod, exp: Math.floor(Date.now() / 1000) + 900 });
  return token;
};
const adminToken = createToken(admin, 'totp');
const memberToken = createToken(member, 'totp');
const missingMfaToken = createToken(admin, '');
const sku = 'qa_' + randomUUID();
const country = 'NG';
const currency = 'NGN';
const webProgram = 'qa_web_' + randomUUID();
const storeProgram = 'qa_ios_' + randomUUID();
// Keep every price in this rehearsal within a small, unique future window.
const start = Date.now() + 86400000;
const effectiveFrom = new Date(start).toISOString();
const effectiveTo = new Date(start + 3600000).toISOString();
const midpoint = new Date(start + 1800000).toISOString();
const webPrice = { sku, country, currency, channel: 'WEB', effectiveFrom, effectiveTo, amountMinor: '10000' };
let server;
let app;
let origin;

function validGrant(header) {
  const [body, mac] = (header || '').replace(/^Bearer /, '').split('.');
  if (!body || !mac) return false;
  const expected = createHmac('sha256', process.env.TOKEN_SECRET).update(body).digest('base64url');
  if (mac !== expected) return false;
  const claim = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return claim.scope === 'session-check' && claim.sub === 'session-validator' && claim.exp > Date.now() / 1000;
}

async function httpCall(method, route, token, body) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(origin + '/admin/pricing/' + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function create(route, input) {
  const result = await httpCall('POST', route, adminToken, input);
  expect(result.status).toBe(201);
  expect(result.body.id).toEqual(expect.any(String));
  return result.body.id;
}

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'POST' || req.url !== '/internal/session' || !validGrant(req.headers.authorization)) {
      res.writeHead(403).end('{}');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const session = sessions.get(JSON.parse(body).token);
    res.writeHead(session ? 200 : 401).end(JSON.stringify(session || {}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.PRICING_SESSION_URL = 'http://127.0.0.1:' + server.address().port + '/internal/session';
  await db.staffRoleAssignment.create({ data: { memberId: admin, role: 'FINANCE_ADMIN', grantedBy: randomUUID() } });
  await db.product.create({ data: { sku, kind: 'CONSUMABLE', creditKind: 'BOOST', units: 1 } });
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await db.$disconnect();
});

test('session checks and finance authorization protect every admin operation', async () => {
  for (const [method, route] of [['POST','fees'],['POST','points'],['POST','prices'],['GET','prices'],['POST','quote']]) {
    for (const [token, status] of [[undefined,401],['expired-or-revoked',401],[memberToken,403],[missingMfaToken,403]]) {
      const result = await httpCall(method, route, token, method === 'GET' ? undefined : {});
      expect(result.status).toBe(status);
    }
  }
});

test('invalid money and an unknown product are rejected before billing data is written', async () => {
  const count = () => db.priceCatalog.count({ where: { sku } });
  const before = await count();
  for (const amountMinor of ['0', '-1', '2.5', '9223372036854775808', 100]) {
    const response = await httpCall('POST', 'prices', adminToken, { ...webPrice, amountMinor });
    expect(response.status).toBe(400);
  }
  const missing = await httpCall('POST', 'prices', adminToken, { ...webPrice, sku: 'missing_' + randomUUID() });
  expect([400,404,422]).toContain(missing.status);
  expect(await count()).toBe(before);
});

test('price replacement preserves history and concurrent edits cannot both win', async () => {
  const priceId = await create('prices', webPrice);
  const overlap = { ...webPrice, amountMinor: '12000', effectiveFrom: midpoint };
  const conflict = await httpCall('POST', 'prices', adminToken, overlap);
  expect(conflict.status).toBe(409);
  const proposed = { ...overlap, replacePriceId: priceId };
  const attempts = await Promise.all([
    httpCall('POST', 'prices', adminToken, proposed),
    httpCall('POST', 'prices', adminToken, proposed),
  ]);
  expect(attempts.map(result => result.status).sort()).toEqual([201,409]);
  const nextId = attempts.find(result => result.status === 201).body.id;
  const original = await db.priceCatalog.findUniqueOrThrow({ where: { id: priceId } });
  expect(original.effectiveTo.toISOString()).toBe(midpoint);
  expect(original.amountMinor).toBe(10000n);
  const query = new URLSearchParams({ sku, country, currency, channel: 'WEB', at: midpoint });
  const catalog = await httpCall('GET', 'prices?' + query, adminToken);
  expect(catalog.status).toBe(200);
  expect(JSON.stringify(catalog.body)).toContain(nextId);
  expect(JSON.stringify(catalog.body)).not.toContain(priceId);
  const audits = await db.accessAudit.findMany({ where: { actorId: admin, targetId: { in: [priceId,nextId] } } });
  expect(new Set(audits.map(row => row.targetId))).toEqual(new Set([priceId,nextId]));
});

test('quote chooses an effective storefront point using the matching fee programs', async () => {
  const quoteSku = 'qa_' + randomUUID();
  await db.product.create({ data: { sku: quoteSku, kind: 'CONSUMABLE', creditKind: 'BOOST', units: 1 } });
  await create('prices', { ...webPrice, sku: quoteSku });
  await create('fees', { channel: 'WEB', country, program: webProgram, effectiveFrom, feeRate: '0.02' });
  await create('fees', { channel: 'IOS', country, program: storeProgram, effectiveFrom, feeRate: '0.30' });
  for (const amountMinor of ['13999','14000','16000']) {
    await create('points', { country, currency, channel: 'IOS', amountMinor, effectiveFrom, effectiveTo });
  }
  const query = { sku: quoteSku, country, currency, channel: 'IOS', at: midpoint, webProgram, storeProgram };
  const result = await httpCall('POST', 'quote', adminToken, query);
  expect([200,201]).toContain(result.status);
  expect(result.body.amountMinor).toBe('14000');
  const otherMarket = await httpCall('POST', 'quote', adminToken, { ...query, currency: 'USD' });
  expect([404,409,422]).toContain(otherMarket.status);
});
test('replacement and audit changes roll back together when a later price overlaps', async () => {
  const rollbackSku = 'qa_' + randomUUID();
  await db.product.create({ data: { sku: rollbackSku, kind: 'CONSUMABLE', creditKind: 'BOOST', units: 1 } });
  const first = await create('prices', { ...webPrice, sku: rollbackSku, effectiveTo: midpoint });
  await create('prices', { ...webPrice, sku: rollbackSku, effectiveFrom: midpoint });
  const rejected = await httpCall('POST', 'prices', adminToken, {
    ...webPrice, sku: rollbackSku, replacePriceId: first, effectiveFrom: new Date(start + 600000).toISOString(),
  });
  expect(rejected.status).toBe(409);
  const retained = await db.priceCatalog.findUniqueOrThrow({ where: { id: first } });
  expect(retained.effectiveTo.toISOString()).toBe(midpoint);
  expect(await db.accessAudit.count({ where: { actorId: admin, targetId: first } })).toBe(1);
});

test('revoking the role denies the next request in an existing authenticated session', async () => {
  const revokedUser = randomUUID();
  const token = createToken(revokedUser, 'totp');
  const assignment = await db.staffRoleAssignment.create({
    data: { memberId: revokedUser, role: 'GLOBAL_ADMIN', grantedBy: randomUUID() },
  });
  const query = new URLSearchParams({ sku, country, currency, channel: 'WEB', at: midpoint });
  const path = 'prices?' + query;
  expect((await httpCall('GET', path, token)).status).toBe(200);
  await db.staffRoleAssignment.update({ where: { id: assignment.id }, data: { revokedAt: new Date() } });
  expect((await httpCall('GET', path, token)).status).toBe(403);
});

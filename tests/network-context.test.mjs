import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {buildNetworkLookup, edgeLocationHeaders, networkContext, networkObservationHeaders} from '../services/network-context.mjs';

const timestamp = Date.parse('2026-11-13T00:00:00Z');
const expiresAt = '2026-11-14T00:00:00Z';
const feed = ranges => ({expiresAt, ranges});
const range = (cidr, flags, estimate = null) => ({cidr, flags, estimate});
const endpoint = '/api/auth/privacy/location';

test('country suggestions require a trusted edge and omit VPN and private network addresses', () => {
  const lookup = buildNetworkLookup(feed([
    {...range('1.1.1.0/24', []), country: 'NG'},
    {...range('1.1.1.1/32', ['vpn']), country: 'NG'},
  ]), () => timestamp);
  const proof = 'a'.repeat(48);
  const {countryHint} = networkContext({env:{NETWORK_RISK_EDGE_IP:'127.0.0.1', NETWORK_RISK_EDGE_SECRET:proof}, lookup});
  const request = (ip, supplied = proof) => ({socket:{remoteAddress:'127.0.0.1'}, headers:{'x-solace-edge-proof':supplied, 'x-solace-edge-client-ip':ip}});
  assert.equal(countryHint(request('1.1.1.2')), 'NG');
  assert.equal(countryHint(request('1.1.1.2','spoofed')), null);
  assert.equal(countryHint(request('1.1.1.1')), null);
  assert.equal(countryHint(request('192.168.100.68')), null);
});

test('offline network lookup is bounded by feed freshness and prefers the longest prefix', () => {
  let clock = timestamp;
  const estimate = {latitude: 6.45, longitude: 3.4, radiusKm: 150};
  const lookup = buildNetworkLookup(feed([
    range('1.1.1.0/24', ['vpn'], estimate),
    range('1.1.1.8/32', ['tor', 'proxy']),
    range('1.1.1.9/32', []),
    range('2606:4700::/32', ['proxy']),
    range('2606:4700::1/128', ['vpn']),
  ]), () => clock);
  assert.deepEqual(lookup('1.1.1.7'), {flags: ['vpn'], estimate});
  assert.deepEqual(lookup('::ffff:101:108'), {flags: ['proxy', 'tor'], estimate: null});
  assert.deepEqual(lookup('::FFFF:1.1.1.8'), {flags: ['proxy', 'tor'], estimate: null});
  assert.equal(lookup('1.1.1.9'), null);
  assert.deepEqual(lookup('2606:4700:0:0:0:0:0:1'), {flags: ['vpn'], estimate: null});
  assert.deepEqual(lookup('2606:4700::2'), {flags: ['proxy'], estimate: null});
  assert.equal(lookup('8.8.8.8'), null);
  clock = Date.parse(expiresAt);
  assert.equal(lookup('1.1.1.7'), null);
});

test('network lookup excludes private, reserved and malformed addresses regardless of feed', () => {
  const lookup = buildNetworkLookup(feed([range('0.0.0.0/0', ['vpn']), range('::/0', ['tor'])]), () => timestamp);
  for (const address of [
    '10.0.0.1', '172.31.1.1', '192.168.0.1', '100.64.0.1', '127.0.0.1', '169.254.0.1',
    '192.0.2.1', '198.51.100.1', '203.0.113.1', '239.1.0.1', '240.1.0.1', '::1',
    '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2001:db8::1', '3fff::1',
    '2002::1', '2001::1', '2001:4860::1%eth0', '1.1.1.1, 127.0.0.1',
    '1.1.1.1:8080', '1.01.1.1', ' 1.1.1.1 ', null, ['1.1.1.1'],
  ]) assert.equal(lookup(address), null, String(address));
  assert.deepEqual(lookup('8.8.8.8'), {flags: ['vpn'], estimate: null});
  assert.deepEqual(lookup('2001:4860::1'), {flags: ['tor'], estimate: null});
});

test('offline feed rejects duplicate ranges, non-canonical prefixes, invalid flags and unusable estimates', () => {
  for (const invalid of [
    null, {},
    {expiresAt: '2026-02-30T00:00:00Z', ranges: []},
    feed(Array(20001).fill(null)),
    feed([range('1.1.1.1/24', ['vpn'])]),
    feed([range('1.1.1.1/33', ['vpn'])]),
    feed([range('2606:4700::/32', ['tor']), range('2606:4700:0:0:0:0:0:0/32', ['proxy'])]),
    feed([range('::ffff:1.1.1.1/128', ['vpn'])]),
    feed([range('1.1.1.1/32', ['vpn', 'vpn'])]),
    feed([range('1.1.1.1/32', ['unknown'])]),
    feed([range('1.1.1.1/32', [], {latitude: 20, longitude: 180, radiusKm: 0})]),
  ]) assert.throws(() => buildNetworkLookup(invalid, () => timestamp));
});

test('gateway signs only a checked session and explicit location consent from its trusted edge', async t => {
  const base = path.resolve(tmpdir());
  const directory = await mkdtemp(path.join(base, 'solace-network-feed-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(directory)), base);
    assert.match(path.basename(directory), /^solace-network-feed-[a-z0-9]+$/i);
    await rm(directory, {recursive: true, force: true});
  });
  const file = path.join(directory, 'data.json');
  await writeFile(file, JSON.stringify(feed([range('1.1.1.1/32', ['tor'])])));
  const proof = 'a'.repeat(48);
  const env = {NETWORK_RISK_DATA_FILE: file, NETWORK_RISK_EDGE_IP: '127.0.0.1', NETWORK_RISK_EDGE_SECRET: proof};
  const sign = value => JSON.stringify(value);
  const make = config => networkObservationHeaders({env: config, sign, now: () => timestamp});
  const headers = make(env);
  const sid = 'x'.repeat(43);
  const claims = {sub: 'synthetic-account', sid};
  const opted = {version: 0, noticeVersion: 'location-area-v2', consent: true, latCell: 9, lonCell: 0, networkReview: true};
  const body = JSON.stringify(opted);
  const trusted = {
    method: 'PUT', socket: {remoteAddress: '::ffff:127.0.0.1'},
    headers: {'x-solace-edge-client-ip': '1.1.1.1', 'x-solace-edge-proof': proof},
  };
  const withoutProof = {...trusted, headers: {'x-solace-edge-client-ip': '1.1.1.1'}};
  assert.deepEqual(headers(withoutProof, endpoint, claims, body), {});
  assert.deepEqual(headers({...trusted, socket: {remoteAddress: '127.0.0.2'}}, endpoint, claims, body), {});
  assert.deepEqual(headers(trusted, endpoint, null, body), {});
  assert.deepEqual(headers(trusted, endpoint + '/other', claims, body), {});
  assert.deepEqual(headers({...trusted, method: 'GET'}, endpoint, claims, body), {});
  for (const changed of [
    {...opted, networkReview: false}, {...opted, consent: false}, {...opted, version: -1},
    {...opted, noticeVersion: 'location-area-v1'}, {...opted, latCell: 720}, {...opted, lonCell: 0.1},
    {...opted, unexpected: true},
  ]) assert.deepEqual(headers(trusted, endpoint, claims, JSON.stringify(changed)), {});

  const result = headers(trusted, endpoint, claims, body)['x-solace-network-observation'];
  const digest = data => createHash('sha256').update(data).digest('hex');
  assert.deepEqual(JSON.parse(result), {
    scope: 'network-observation', sub: 'synthetic-account', sessionDigest: digest(sid), bodyDigest: digest(body),
    network: {flags: ['tor'], estimate: null}, exp: timestamp / 1000 + 15,
  });
  assert.equal(result.includes('1.1.1.1'), false);
  assert.deepEqual(make({...env, NETWORK_RISK_EDGE_SECRET: ''})(trusted, endpoint, claims, body), {});
  assert.deepEqual(make({})(trusted, endpoint, claims, body), {});
  const privateEdge = make({...env, NETWORK_RISK_EDGE_IP: '172.20.0.5', NETWORK_RISK_EDGE_SECRET: ''});
  assert.ok(privateEdge({...withoutProof, socket: {remoteAddress: '172.20.0.5'}}, endpoint, claims, body)['x-solace-network-observation']);
});

test('preview edge forwards its observed peer and private proof, replacing all caller-provided context', () => {
  const req = {
    method: 'PUT', socket: {remoteAddress: '127.0.0.1'},
    headers: {'x-solace-edge-client-ip': '1.1.1.1', 'x-solace-edge-proof': 'forged', 'x-solace-network-observation': 'forged'},
  };
  assert.deepEqual(edgeLocationHeaders(req, endpoint, 'wrong'), {});
  const proof = 'a'.repeat(48);
  assert.deepEqual(edgeLocationHeaders(req, endpoint, proof), {
    'x-solace-edge-client-ip': '127.0.0.1', 'x-solace-edge-proof': proof,
  });
  assert.deepEqual(edgeLocationHeaders({...req, method: 'DELETE'}, endpoint, proof), {});
});

import {createHash, timingSafeEqual} from 'node:crypto';
import {constants, openSync, fstatSync, readSync, closeSync} from 'node:fs';
import {isIP} from 'node:net';
import regionData from '../shared/regions.json' with {type:'json'};

const locationPath = '/api/auth/privacy/location';
export const countryHintPath = '/api/global/country-hint';
const countries = new Set(regionData.regions.map(region => region.code));
const edgeAddressHeader = 'x-solace-edge-client-ip';
const edgeProofHeader = 'x-solace-edge-proof';
const networkHeader = 'x-solace-network-observation';
const maxFeedBytes = 2 * 1024 * 1024;
const maxRanges = 20000;
const flags = ['vpn', 'proxy', 'tor'];
const bits = {4: 32, 6: 128};
const sha256 = value => createHash('sha256').update(value).digest('hex');
const edgeSecretValid = value => typeof value === 'string' && /^[\w-]{48,128}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function ipv4Number(ip) {
  return ip.split('.').reduce((value, octet) => (value << 8n) | BigInt(octet), 0n);
}

function address(input) {
  if (typeof input !== 'string' || input.length > 45 || input.includes('%')) return null;
  const version = isIP(input);
  if (version === 4) return {version, value: ipv4Number(input)};
  if (version !== 6) return null;
  let ip = input;
  if (ip.includes('.')) {
    const split = ip.lastIndexOf(':') + 1;
    const value = ipv4Number(ip.slice(split));
    ip = ip.slice(0, split) + (value >> 16n).toString(16) + ':' + (value & 65535n).toString(16);
  }
  const [head, tail] = ip.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const groups = tail === undefined ? start : [...start, ...Array(8 - start.length - end.length).fill('0'), ...end];
  const value = groups.reduce((total, group) => (total << 16n) | BigInt('0x' + group), 0n);
  if (value >> 32n === 65535n) return {version: 4, value: value & 0xffffffffn};
  return {version, value};
}

function prefix(cidr) {
  const parts = typeof cidr === 'string' && cidr.match(/^([^/]+)\/(0|[1-9]\d{0,2})$/);
  const network = parts && address(parts[1]);
  if (!network || network.version !== isIP(parts[1])) throw new Error('Invalid network range');
  const length = Number(parts[2]);
  if (length > bits[network.version]) throw new Error('Invalid network prefix');
  const shift = BigInt(bits[network.version] - length);
  const key = network.value >> shift;
  if (key << shift !== network.value) throw new Error('Network range has host bits');
  return {...network, shift, key};
}

const matches = (ip, net) => ip.version === net.version && ip.value >> net.shift === net.key;
const localNetworks = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'].map(prefix);
const loopback = ['127.0.0.0/8', '::1/128'].map(prefix);
// Exclude special-purpose ranges conservatively, including globally reachable anycast exceptions.
const special = [...localNetworks, ...loopback, ...[
  '0.0.0.0/8', '100.64.0.0/10', '169.254.0.0/16', '192.0.0.0/24', '192.0.2.0/24',
  '192.31.196.0/24', '192.52.193.0/24', '192.88.99.0/24', '192.175.48.0/24',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3fff::/20',
].map(prefix)];
const ipv6Global = prefix('2000::/3');

function usableClient(ip) {
  return ip && (ip.version === 4 || matches(ip, ipv6Global)) && !special.some(net => matches(ip, net));
}

function readBoundedFeed(file) {
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > maxFeedBytes) throw new Error('Invalid network feed file');
    const buffer = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const read = readSync(fd, buffer, size, buffer.length - size, null);
      if (!read) break;
      size += read;
    }
    if (size !== info.size) throw new Error('Network feed changed during loading');
    return JSON.parse(buffer.subarray(0, size).toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

function normalizeEstimate(estimate) {
  if (estimate == null) return null;
  if (!object(estimate)) throw new Error('Invalid network location estimate');
  const {latitude, longitude, radiusKm} = estimate;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) ||
      Math.abs(longitude) > 180 || !Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 20000) {
    throw new Error('Invalid network location estimate');
  }
  return {latitude, longitude, radiusKm};
}

export function buildNetworkLookup(feed, now = Date.now) {
  const {expiresAt, ranges} = feed ?? {};
  const expires = typeof expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expiresAt)
    ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(expires) || new Date(expires).toISOString() !== expiresAt.replace(/(:\d{2})Z$/, '$1.000Z') ||
      !Array.isArray(ranges) || ranges.length > maxRanges) {
    throw new Error('Invalid network feed');
  }
  const indexes = {4: new Map(), 6: new Map()};
  for (const range of ranges) {
    if (!object(range) || !Array.isArray(range.flags) || range.flags.length > flags.length ||
        range.flags.some(flag => !flags.includes(flag)) || new Set(range.flags).size !== range.flags.length) {
      throw new Error('Invalid network risk flags');
    }
    const {version, shift, key} = prefix(range.cidr);
    const group = indexes[version].get(shift) ?? new Map();
    if (group.has(key)) throw new Error('Duplicate network range');
    if (range.country != null && !countries.has(range.country)) throw new Error('Invalid network country');
    group.set(key, {flags: flags.filter(flag => range.flags.includes(flag)), estimate: normalizeEstimate(range.estimate), ...(range.country ? {country: range.country} : {})});
    indexes[version].set(shift, group);
  }
  const ordered = Object.fromEntries(Object.entries(indexes).map(([version, index]) =>
    [version, [...index].sort(([a], [b]) => Number(a - b))]));
  return input => {
    if (expires <= now()) return null;
    const ip = address(input);
    if (!usableClient(ip)) return null;
    for (const [shift, group] of ordered[ip.version]) {
      const network = group.get(ip.value >> shift);
      if (network) return network.flags.length || network.estimate || network.country ? network : null;
    }
    return null;
  };
}

function authorizedEdge(req, configured, proof) {
  const peer = address(req.socket.remoteAddress);
  if (!peer || peer.version !== configured.version || peer.value !== configured.value) return false;
  if (!proof) return true;
  const supplied = req.headers[edgeProofHeader];
  return typeof supplied === 'string' && /^[\w-]+$/.test(supplied) && supplied.length === proof.length &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(proof));
}

function optedIn(body) {
  if (typeof body !== 'string' || body.length > 1024) return false;
  const value = JSON.parse(body);
  return object(value) && Object.keys(value).length === 6 && value.noticeVersion === 'location-area-v2' &&
    value.networkReview === true && value.consent === true && Number.isSafeInteger(value.version) &&
    value.version >= 0 && Number.isInteger(value.latCell) && value.latCell >= 0 && value.latCell < 720 &&
    Number.isInteger(value.lonCell) && value.lonCell >= 0 && value.lonCell < 1440;
}

export function networkContext({env = process.env, sign, now = Date.now, lookup: suppliedLookup} = {}) {
  const file = env.NETWORK_RISK_DATA_FILE;
  const configured = address(env.NETWORK_RISK_EDGE_IP);
  const unavailable = {observationHeaders: () => ({}), countryHint: () => null};
  if ((!file && !suppliedLookup) || !configured) return unavailable;
  const proof = env.NETWORK_RISK_EDGE_SECRET;
  const local = loopback.some(net => matches(configured, net));
  if (local ? !edgeSecretValid(proof) : !localNetworks.some(net => matches(configured, net))) return unavailable;
  let lookup;
  try {
    lookup = suppliedLookup ?? buildNetworkLookup(readBoundedFeed(file), now);
  } catch {
    console.error('network_risk_feed_unavailable');
    return unavailable;
  }
  const fromEdge = req => authorizedEdge(req, configured, local ? proof : null) ? lookup(req.headers[edgeAddressHeader]) : null;
  return {
    countryHint(req) {
      const network = fromEdge(req);
      return network?.flags.length ? null : network?.country ?? null;
    },
    observationHeaders(req, pathname, claims, body) {
      if (pathname !== locationPath || req.method !== 'PUT' || !claims?.sid || !optedIn(body)) return {};
      const network = fromEdge(req);
      if (!network || (!network.flags.length && !network.estimate)) return {};
      return {[networkHeader]: sign({
        scope: 'network-observation', sub: claims.sub, sessionDigest: sha256(claims.sid),
        bodyDigest: sha256(body), network: {flags: network.flags, estimate: network.estimate}, exp: Math.floor(now() / 1000) + 15,
      })};
    },
  };
}

export const networkObservationHeaders = options => networkContext(options).observationHeaders;

export function edgeLocationHeaders(req, pathname, proof = process.env.NETWORK_RISK_EDGE_SECRET) {
  if (!(req.method === 'PUT' && pathname === locationPath || req.method === 'GET' && pathname === countryHintPath) || !edgeSecretValid(proof) ||
      !address(req.socket.remoteAddress)) return {};
  return {[edgeAddressHeader]: req.socket.remoteAddress, [edgeProofHeader]: proof};
}

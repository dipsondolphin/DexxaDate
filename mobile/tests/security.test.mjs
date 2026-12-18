import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiOrigin, membershipBrowserUrl, validSession } from '../security-policy.mjs';
test('production endpoints reject insecure, ambiguous and credential-bearing URLs', () => {
  for (const value of [undefined, 'http://10.0.2.2:4173', 'file:///tmp', 'https://user:secret@example.test', 'https://example.test/api', 'https://example.test/?token=secret', 'https://example.test/#secret'])
    assert.throws(() => apiOrigin(value));
  assert.equal(apiOrigin('https://example.test/'), 'https://example.test');
});
test('local HTTP exception cannot reach arbitrary hosts', () => {
  assert.equal(apiOrigin('http://10.0.2.2:4173', true), 'http://10.0.2.2:4173');
  for (const value of ['http://example.test', 'http://10.0.2.2.evil.test', 'http://192.168.1.2']) assert.throws(() => apiOrigin(value, true));
});
test('saved credentials fail closed when expired or malformed', () => {
  const now = 1000000, token = 'x'.repeat(40);
  assert.equal(validSession({ token, expiresAt: now + 900000 }, now), true);
  assert.equal(validSession({ token, expiresAt: now + 3600000 }, now), true);
  for (const value of [null, {}, { token, expiresAt: now }, { token, expiresAt: Infinity }, { token, expiresAt: now + 86400000 }, { token: 'x', expiresAt: now + 5000 }])
    assert.equal(validSession(value, now), false);
});
test('browser checkout has a fixed portal route and never carries account credentials', () => {
  assert.equal(membershipBrowserUrl('https://billing.example.test'), 'https://billing.example.test/?view=membership');
  assert.equal(membershipBrowserUrl('http://127.0.0.1:20608', true), 'http://127.0.0.1:20608/?view=membership');
  for (const value of ['http://127.0.0.1:20608', 'https://billing.example.test/?token=secret', 'https://account@example.test', 'https://billing.example.test/redirect']) {
    assert.throws(() => membershipBrowserUrl(value));
  }
});

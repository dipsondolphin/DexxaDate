const previewHosts = new Set(['127.0.0.1', 'localhost', '10.0.2.2']);
export function apiOrigin(value, localPreview = false) {
  if (!value) throw new Error('The API address has not been configured for this build.');
  let url;
  try { url = new URL(value); } catch { throw new Error('The API address is invalid.'); }
  if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname))
    throw new Error('Use an API origin without credentials, a path, query or fragment.');
  if (url.protocol !== 'https:' && !(localPreview && url.protocol === 'http:' && previewHosts.has(url.hostname)))
    throw new Error('HTTPS is required. HTTP is restricted to an explicit local emulator preview.');
  return url.origin;
}
export function membershipBrowserUrl(value, localPreview = false) {
  return new URL('/?view=membership', apiOrigin(value, localPreview)).href;
}
export function validSession(value, now = Date.now()) {
  return Boolean(value && typeof value.token === 'string' && value.token.length > 20 &&
    Number.isFinite(value.expiresAt) && value.expiresAt > now && value.expiresAt <= now + 61 * 60 * 1000);
}

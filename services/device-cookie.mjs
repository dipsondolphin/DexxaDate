const cookieName = '__Host-solace-device';
const deviceTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function isDeviceCookieRoute(path, method) {
  return (path === '/login' || path === '/login/mfa') && method === 'POST'
    || path === '/devices' && (method === 'GET' || method === 'POST')
    || /^\/devices\/[a-f0-9-]{36}$/.test(path) && method === 'DELETE';
}

export function deviceCookieValue(header) {
  if (typeof header !== 'string') return null;
  const values = header.split(';').map(part => part.trim()).filter(part => part.startsWith(cookieName + '='));
  if (values.length !== 1) return null;
  const token = values[0].slice(cookieName.length + 1);
  return deviceTokenPattern.test(token) ? token : null;
}

export function forwardDeviceCookie(path, method, header) {
  if (!isDeviceCookieRoute(path, method)) return {};
  const token = deviceCookieValue(header);
  return token ? {Cookie: cookieName + '=' + token} : {};
}

export function deviceSetCookie(token, maxAge) {
  return `${cookieName}=${token}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

export function deviceCookieResponse(path, method, response) {
  if (!response.ok || method === 'GET' || !path.startsWith('/devices') || !isDeviceCookieRoute(path, method)) {
    return {};
  }
  const value = response.headers.get('set-cookie');
  return value?.startsWith(cookieName + '=') ? {'Set-Cookie': value} : {};
}

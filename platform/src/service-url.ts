import {isIP} from 'node:net';
// Plain HTTP beyond loopback is opt-in for exact private service DNS names.
// The deployment must keep that network and these service ports private.
export function trustedServiceUrl(value:string):URL {
  const u=new URL(value),allow=(process.env.INTERNAL_HTTP_SERVICE_HOSTS??'').split(',').filter(Boolean);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  const privateService=!isIP(u.hostname)&&/^[a-z][a-z0-9-]{0,62}$/.test(u.hostname)&&allow.includes(u.hostname);
  if(u.username||u.password||u.hash||u.search||!(u.protocol==='https:'||u.protocol==='http:'&&(loopback||privateService)))throw Error('Trusted service URL required');
  return u;
}

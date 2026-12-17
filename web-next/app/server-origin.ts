import {isIP} from 'node:net';
export function serverOrigin(name:string){
 const u=new URL(process.env[name]??'');
 const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
 const internal=name!=='APP_PUBLIC_ORIGIN'&&!isIP(u.hostname)&&/^[a-z][a-z0-9-]{0,62}$/.test(u.hostname)&&
  (process.env.INTERNAL_HTTP_SERVICE_HOSTS??'').split(',').includes(u.hostname);
 if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&(local||internal)))throw Error('Invalid service configuration');
 return u.origin;
}

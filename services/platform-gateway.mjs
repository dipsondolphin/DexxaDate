import {binary,actor,streamResult} from './runtime.mjs';
import {DomainError} from './domain.mjs';
import {Readable} from 'node:stream';
import {isIP} from 'node:net';
export function platformClientAddress(req){
 const peer=req.socket.remoteAddress??'',normalized=peer.replace(/^::ffff:/,'');
 const proxies=(process.env.PLATFORM_TRUSTED_PROXY_IPS??'').split(',').filter(Boolean),header=process.env.PLATFORM_CLIENT_IP_HEADER??'';
 const value=/^x-[a-z0-9-]{1,50}$/.test(header)?req.headers[header]:undefined;
 return proxies.includes(normalized)&&typeof value==='string'&&isIP(value)?value:peer;
}
const allowed=[/^\/verification(?:\/(?:access|device|reports|blocks|camera-tickets))?$/,
 /^\/verification\/contact(?:\/(?:request|verify))?$/, /^\/verification\/consent(?:\/withdraw)?$/,
 /^\/verification\/photos(?:\/[a-f0-9-]{36}\/complete)?$/, /^\/verification\/identity(?:\/[a-f0-9-]{36}\/refresh)?$/,
 /^\/billing\/(?:catalog|me|orders)$/, /^\/billing\/orders\/[a-f0-9-]{36}(?:\/verify)?$/,
 /^\/billing\/subscriptions\/[a-f0-9-]{36}\/cancel$/, /^\/billing\/mobile\/(?:catalog|entitlements|credits|sync|reservations)$/,
 /^\/billing\/mobile\/reservations\/[a-f0-9-]{36}\/release$/, /^\/admin\/trust(?:\/(?:cases\/[a-f0-9-]{36}|members\/[a-f0-9-]{36}\/risk))?$/];
export function platformOrigin(){
 try{
  const u=new URL(process.env.PLATFORM_API_URL??'');
  const allowed=(process.env.PLATFORM_HTTP_SERVICE_HOSTS??'').split(',').map(host=>host.trim()).filter(Boolean);
  const privateService=!isIP(u.hostname)&&/^[a-z][a-z0-9-]{0,62}$/.test(u.hostname)&&allowed.includes(u.hostname);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&(loopback||privateService)))throw Error();
  return u.origin;
 }catch{throw new DomainError(503,'This service is temporarily unavailable');}
}
export async function platformGateway(req,url){
 if(!url.pathname.startsWith('/api/platform/'))return undefined;
 if(process.env.PLATFORM_ENABLED!=='true')throw new DomainError(503,'This service is not available yet');
 const path=url.pathname.slice('/api/platform'.length);
 const webhook=/^\/(billing\/webhooks\/(?:stripe|paddle|paystack|flutterwave|revenuecat)|verification\/webhooks\/(?:smile|sumsub))$/.test(path)&&req.method==='POST';
 if(!webhook&&!allowed.some(rule=>rule.test(path)))throw new DomainError(404,'Not found');
 if(!['GET','POST'].includes(req.method))throw new DomainError(405,'Method not allowed');
 if(!webhook){const member=actor(req);if(member.scope)throw new DomainError(403,'Member session required');}
 const headers={'Content-Type':'application/json',...(req.headers.authorization?{Authorization:req.headers.authorization}:{})};
 for(const name of ['stripe-signature','paddle-signature','paystack-signature','x-paystack-signature','verif-hash','x-revenuecat-webhook-signature','x-payload-digest','x-payload-digest-alg','response-signature','response-timestamp'])
   if(webhook&&typeof req.headers[name]==='string')headers[name]=req.headers[name];
 headers['X-Forwarded-For']=platformClientAddress(req);
 const body=req.method==='POST'?await binary(req,32768):undefined;
 let response;
 try{response=await fetch(platformOrigin()+path+url.search,{method:req.method,headers,body,redirect:'error',signal:AbortSignal.timeout(45000)});}
 catch{throw new DomainError(503,'This service is temporarily unavailable');}
 return streamResult(Readable.fromWeb(response.body),{'Content-Type':'application/json','Cache-Control':'no-store, private'},response.status);
}
export async function platformMemberAccess(req){
 if(process.env.TRUST_ENFORCEMENT_ENABLED!=='true')return;
 let response;
 try{response=await fetch(platformOrigin()+'/verification/access',{headers:{Authorization:req.headers.authorization??''},redirect:'error',signal:AbortSignal.timeout(2500)});}
 catch{throw new DomainError(503,'Account safety checks are temporarily unavailable');}
 if(!response.ok)throw new DomainError(503,'Account safety checks are temporarily unavailable');
 let result;try{result=await response.json();}catch{throw new DomainError(503,'Account safety checks are temporarily unavailable');}
 if(!result||typeof result.allowed!=='boolean')throw new DomainError(503,'Account safety checks are temporarily unavailable');
 if(!result.allowed)throw new DomainError(403,'Your account needs a safety review before you can continue');
}
export async function platformVisible(req,ids){
 if(process.env.TRUST_ENFORCEMENT_ENABLED!=='true')return ids;
 try{
  const response=await fetch(platformOrigin()+'/verification/visibility',{method:'POST',headers:{Authorization:req.headers.authorization??'','Content-Type':'application/json'},body:JSON.stringify({ids}),redirect:'error',signal:AbortSignal.timeout(2500)});
  if(!response.ok)throw Error();const result=await response.json();if(!Array.isArray(result.ids)||result.ids.some(id=>!ids.includes(id)))throw Error();return result.ids;
 }catch{throw new DomainError(503,'Member safety checks are temporarily unavailable');}
}

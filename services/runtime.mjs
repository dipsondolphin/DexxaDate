import http from'node:http';import{createHmac,timingSafeEqual}from'node:crypto';import{pipeline}from'node:stream/promises';import{DomainError}from'./domain.mjs';
const streamMarker=Symbol('private-response-stream');
export const streamResult=(body,headers,status=200)=>({[streamMarker]:true,body,headers,status});
export const secret=process.env.TOKEN_SECRET;if(!secret||secret.length<48)throw new Error('TOKEN_SECRET must be at least 48 characters');
export function sign(data){const body=Buffer.from(JSON.stringify({...data,exp:data.exp??Math.floor(Date.now()/1000)+900})).toString('base64url');return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');}
export function verify(token){const[body,sig,...rest]=(typeof token==='string'?token:'').split('.');const expected=createHmac('sha256',secret).update(body||'').digest();const actual=Buffer.from(sig||'','base64url');if(rest.length||actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new DomainError(401,'Invalid session');let data;try{data=JSON.parse(Buffer.from(body,'base64url').toString());}catch{throw new DomainError(401,'Invalid session');}if(!data||typeof data.sub!=='string'||!Number.isFinite(data.exp)||data.exp<=Math.floor(Date.now()/1000))throw new DomainError(401,'Session expired');return data;}
export async function json(req){const raw=await binary(req,65536);try{const value=JSON.parse(raw.toString('utf8')||'{}');if(!value||typeof value!=='object'||Array.isArray(value))throw new Error();return value;}catch{throw new DomainError(400,'JSON object required');}}
export async function binary(req,maxBytes,deadlineMs=10000){const declared=req.headers['content-length'];if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes))throw new DomainError(413,'Upload exceeds the allowed size');let size=0;const chunks=[],timer=setTimeout(()=>req.destroy(),deadlineMs);timer.unref();try{for await(const chunk of req){size+=chunk.length;if(size>maxBytes)throw new DomainError(413,'Upload exceeds the allowed size');chunks.push(chunk);}return Buffer.concat(chunks);}finally{clearTimeout(timer);}}
export async function checkAccountSession(req,{privacyRoute=false}={}){
 const token=req.headers.authorization?.replace(/^Bearer /,''),claims=verify(token);
 if(claims.scope)return claims;
 if(typeof claims.sid!=='string'||claims.sid.length!==43)throw new DomainError(401,'Sign in again to create a revocable session');
 try{
  const response=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+(privacyRoute?'/internal/privacy-session':'/internal/session'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'session-validator',scope:'session-check'})},body:JSON.stringify({token}),signal:AbortSignal.timeout(1500)});
  if(!response.ok)throw new DomainError(response.status===401?401:503,response.status===401?'Session expired or revoked':'Session validation unavailable');
  const verified=await response.json();if(verified.sub!==claims.sub||verified.sid!==claims.sid||verified.exp!==claims.exp)throw new DomainError(503,'Session validation unavailable');
  req.solaceActor=verified;return verified;
 }catch(e){if(e.status)throw e;throw new DomainError(503,'Session validation unavailable. Please try again.');}
}
export function serve(port,handler,{sessionAuthority=false,accountProxy=false,requestTimeout=10000}={}){
 const buckets=new Map();
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');
  try{
   const url=new URL(req.url,'http://local');if(url.pathname==='/health'){res.end(JSON.stringify({status:'ok',service:process.env.SERVICE}));return;}
   const providerAuthorization=accountProxy&&process.env.PLATFORM_ENABLED==='true'&&req.method==='POST'&&url.pathname==='/api/platform/billing/webhooks/revenuecat';
   const token=providerAuthorization?undefined:req.headers.authorization?.replace(/^Bearer /,'');
   const claims=token?verify(token):null;
   const internalCheck=sessionAuthority&&['/internal/session','/internal/privacy-session'].includes(url.pathname)&&claims?.scope==='session-check'&&claims?.sub==='session-validator';
   const billingWorker=(url.pathname==='/internal/billing/run'&&claims?.scope==='billing-worker'&&claims?.sub==='billing-worker')||(sessionAuthority&&url.pathname.startsWith('/internal/billing/')&&['billing-proof','billing-customer'].includes(claims?.scope)&&claims?.sub==='membership-service');
   const identityWorker=sessionAuthority&&url.pathname==='/internal/identity/run'&&claims?.scope==='identity-worker'&&claims?.sub==='identity-worker';
   const exportWorker=sessionAuthority&&((url.pathname==='/internal/exports/run'&&claims?.scope==='export-worker'&&claims?.sub==='export-worker')||(url.pathname==='/internal/exports/permit'&&claims?.scope==='export-participant'));
   const notificationWorker=['/internal/date-safety/run','/internal/notifications/run','/internal/notification-delivery','/internal/notifications/permit'].includes(url.pathname)&&['notification-worker','notification-delivery','notification-permit'].includes(claims?.scope);
   const referralInternal=sessionAuthority&&req.method==='POST'&&['/internal/referral-attributions','/internal/referral-attributions/ack','/internal/referral-eligibility'].includes(url.pathname)&&claims?.scope==='referral-attribution'&&claims?.sub==='referral-service';
   const bulkInternal=notificationWorker||url.pathname==='/internal/privacy-export/snapshot'&&claims?.scope==='export-snapshot'&&claims?.sub==='export-coordinator'||url.pathname==='/internal/videos/run'&&claims?.scope==='video-worker'&&claims?.sub==='video-worker'||sessionAuthority&&url.pathname==='/internal/call-status'&&claims?.scope==='call-session-status'&&claims?.sub==='relationship-service'||sessionAuthority&&url.pathname==='/internal/relationship-status'&&claims?.scope==='relationship-status'&&claims?.sub==='relationship-service';
   const callRoute=claims&&!claims.scope&&/^(?:\/api\/relationships)?(?:\/calls(?:\/[a-f0-9-]{36}(?:\/(?:accept|decline|end|ice|signals|heartbeat))?)?|\/connections\/[^/]+\/calls)$/.test(url.pathname);
   const liveRoute=claims&&!claims.scope&&/^(?:\/api\/relationships)?(?:\/events|\/live-settings|\/connections\/[^/]+\/(?:live|typing))$/.test(url.pathname);
   const ip=req.socket.remoteAddress+(callRoute?':calls:'+claims.sub:'')+(liveRoute?':live:'+claims.sub:'')+(internalCheck?':session-check':billingWorker?':billing-worker':identityWorker?':identity-worker':exportWorker?':export-worker':referralInternal?':referral-background':bulkInternal?':internal-background':''),now=Date.now();
   if(buckets.size>10000)for(const[k,v]of buckets)if(now-v.at>60000)buckets.delete(k);
   const bucket=buckets.get(ip);if(bucket&&now-bucket.at<60000){if(++bucket.count>(internalCheck||billingWorker||identityWorker||exportWorker||bulkInternal?6000:referralInternal?600:callRoute?240:120))throw new DomainError(429,'Rate limit exceeded');}else buckets.set(ip,{at:now,count:1});
   const privacyRoute=accountProxy&&(/^\/api\/auth\/privacy(?:\/exports(?:\/[a-f0-9-]{36}\/(?:cancel|retry|download))?|\/consents|\/export|\/deletion|\/location|\/billing(?:\/[a-f0-9-]{36}\/cancel)?)?$/.test(url.pathname)||req.method==='GET'&&(/^\/api\/auth\/privacy\/billing\/receipts(?:\/[a-f0-9-]{36})?$/.test(url.pathname)||url.pathname==='/api/auth/mfa'));
   // Auth can acknowledge a repeat sign-out for a registered, already revoked session.
   const logoutRetry=accountProxy&&req.method==='POST'&&url.pathname==='/api/auth/logout';
   if(claims&&!sessionAuthority&&!logoutRetry)await checkAccountSession(req,{privacyRoute});
   const result=await handler(req,url);if(result?.[streamMarker]){res.statusCode=result.status||200;for(const[k,v]of Object.entries(result.headers))res.setHeader(k,v);await pipeline(result.body,res);}else res.end(JSON.stringify(result));
  }catch(e){if(res.headersSent){res.destroy();return;}res.statusCode=e.status||500;res.end(JSON.stringify({error:e.status?e.message:'Service unavailable'}));}
 });
 server.requestTimeout=requestTimeout;server.headersTimeout=10000;server.listen(port,process.env.HOST||'127.0.0.1',()=>console.log(`Service ready on ${port}`));return server;
}
export function actor(req){return req.solaceActor||verify(req.headers.authorization?.replace(/^Bearer /,''));}

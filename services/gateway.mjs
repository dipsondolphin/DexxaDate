import {deviceCookieResponse,forwardDeviceCookie} from './device-cookie.mjs';
import {platformGateway,platformMemberAccess,platformVisible} from './platform-gateway.mjs';
import {countryHintPath,networkContext} from './network-context.mjs';
import {discoveryFilters} from './saved-searches.mjs';
import {pathToFileURL} from 'node:url';
import{serve,json,binary,actor,sign,streamResult}from'./runtime.mjs';import{Readable}from'node:stream';import{DomainError}from'./domain.mjs';
const origins={hospitality:process.env.HOSPITALITY_URL||'http://127.0.0.1:4107',global:process.env.GLOBAL_URL||'http://127.0.0.1:4106',membership:process.env.MEMBERSHIP_URL||'http://127.0.0.1:4105',referrals:process.env.REFERRAL_URL||'http://127.0.0.1:4104',auth:process.env.AUTH_URL||'http://127.0.0.1:4101',relationships:process.env.RELATIONSHIP_URL||'http://127.0.0.1:4102',profiles:process.env.PROFILE_URL||'http://127.0.0.1:4103'};
const network=networkContext({sign});
export async function gatewayHandler(req,url){
 if(url.pathname.startsWith('/api/platform/'))return platformGateway(req,url);
 const route=url.pathname.match(/^\/api\/(auth|relationships|profiles|referrals|membership|global|hospitality)(\/.*)?$/);
 if(!route)throw new DomainError(404,'Not found');
 const billingWebhook=route[1]==='membership'&&/^\/billing\/webhooks\/(stripe|paystack|flutterwave)$/.test(route[2]||'')&&req.method==='POST';
 const current=!billingWebhook&&route[1]!=='auth'&&!(route[1]==='membership'&&route[2]==='/catalog')&&!(route[1]==='global'&&['/rates','/regions'].includes(route[2]))&&!(route[1]==='hospitality'&&(['/catalog','/venues'].includes(route[2])||/^\/venues\/[^/]+\/availability$/.test(route[2]||'')))?actor(req):null;
 const pathname=route[1]==='profiles'?'/profiles'+(route[2]||''):(route[2]||'/');
 if(req.headers.authorization&&actor(req).scope)throw new DomainError(403,'Service identities cannot use the public gateway');
 if(pathname.includes('/internal/'))throw new DomainError(404,'Not found');
 if(route[1]==='relationships'&&!/^\/(staff|support|safety)(\/|$)/.test(pathname)||route[1]==='profiles'&&['/profiles','/profiles/discovery'].includes(pathname))await platformMemberAccess(req);
 if(url.pathname===countryHintPath&&req.method==='GET')return{country:network.countryHint(req)};
 const chatPhotoUpload=route[1]==='relationships'&&/^\/connections\/[^/]+\/photos$/.test(pathname)&&req.method==='POST';
 const chatPhotoContent=route[1]==='relationships'&&/^\/(staff\/)?conversation-photos\/[a-f0-9-]{36}\/content$/.test(pathname)&&req.method==='GET';
 const profileVoiceUpload=route[1]==='profiles'&&pathname==='/profiles/me/voice-introduction';
 const voiceUpload=(profileVoiceUpload||route[1]==='relationships'&&/^\/connections\/[^/]+\/voice-notes$/.test(pathname))&&req.method==='POST';
 const voiceContent=route[1]==='relationships'&&/^\/(staff\/)?voice-notes\/[a-f0-9-]{36}\/content$/.test(pathname)&&req.method==='GET';
 const photoUpload=route[1]==='profiles'&&pathname==='/profiles/me/media'&&req.method==='POST';
 const videoUpload=route[1]==='profiles'&&pathname==='/profiles/me/video'&&req.method==='POST',upload=photoUpload||videoUpload||voiceUpload||chatPhotoUpload;
 const identityWebhook=route[1]==='auth'&&pathname==='/identity/webhook'&&req.method==='POST';
 const body=identityWebhook||billingWebhook?await binary(req,65536):upload?await binary(req,videoUpload?33554432:voiceUpload?2097152:4194304,videoUpload?120000:voiceUpload?10000:60000):['POST','PUT','PATCH'].includes(req.method)?JSON.stringify(await json(req)):undefined;
 const headers={...forwardDeviceCookie(route[1]==='auth'?pathname:'',req.method,req.headers.cookie),...(chatPhotoUpload&&typeof req.headers['x-photo-consent']==='string'?{'X-Photo-Consent':req.headers['x-photo-consent']}:{}),...(voiceUpload&&typeof req.headers['x-voice-consent']==='string'?{'X-Voice-Consent':req.headers['x-voice-consent']}:{}),...(billingWebhook?Object.fromEntries(['stripe-signature','paystack-signature','verif-hash'].filter(k=>typeof req.headers[k]==='string').map(k=>[k,req.headers[k]])):{}),...(identityWebhook&&typeof req.headers['stripe-signature']==='string'?{'Stripe-Signature':req.headers['stripe-signature']}:{}),'Content-Type':upload?req.headers['content-type']||'application/octet-stream':'application/json',...(upload&&typeof req.headers['x-upload-id']==='string'?{'X-Upload-Id':req.headers['x-upload-id']}:{}),...(req.headers.authorization?{Authorization:req.headers.authorization}:{}),...(typeof req.headers['x-moderation-access']==='string'?{'X-Moderation-Access':req.headers['x-moderation-access']}:{}),...(typeof req.headers.range==='string'?{Range:req.headers.range}:{})};
 Object.assign(headers,network.observationHeaders(req,url.pathname,req.solaceActor,body));
 try{
  const download=route[1]==='auth'&&/^\/privacy\/exports\/[a-f0-9-]{36}\/download$/.test(pathname)&&req.method==='POST';
  const photoContent=route[1]==='profiles'&&/^\/profiles\/media\/(review\/)?[a-f0-9-]{36}\/content$/.test(pathname)&&req.method==='GET';
  const liveEvents=route[1]==='relationships'&&pathname==='/events'&&req.method==='GET';
  const response=await fetch(origins[route[1]]+pathname+url.search,{method:req.method,headers,body,signal:AbortSignal.timeout(liveEvents?65000:download?120000:videoUpload?30000:voiceUpload?28000:chatPhotoUpload?20000:photoUpload?20000:photoContent?6000:3500)});
  if(liveEvents&&response.ok&&response.headers.get('content-type')?.startsWith('text/event-stream'))return streamResult(Readable.fromWeb(response.body),{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, private','X-Accel-Buffering':'no'});
  if(download&&response.ok&&response.headers.get('content-type')==='application/gzip')return streamResult(Readable.fromWeb(response.body),{'Content-Type':'application/gzip','Content-Disposition':response.headers.get('content-disposition')});
  if(photoContent&&response.ok&&response.headers.get('content-type')==='image/webp')return streamResult(Readable.fromWeb(response.body),{'Content-Type':'image/webp','Content-Disposition':'inline; filename="profile-photo.webp"','Cache-Control':'no-store, private','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});
  if(photoContent&&response.ok&&response.headers.get('content-type')==='video/mp4')return streamResult(Readable.fromWeb(response.body),{'Content-Type':'video/mp4','Content-Disposition':'inline; filename="profile-introduction.mp4"','Cache-Control':'no-store, private','Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox",...Object.fromEntries(['content-length','content-range','accept-ranges'].filter(k=>response.headers.has(k)).map(k=>[k,response.headers.get(k)]))},response.status);
  if(photoContent&&response.ok&&response.headers.get('content-type')==='audio/mp4')return streamResult(Readable.fromWeb(response.body),{'Content-Type':'audio/mp4','Content-Disposition':'inline; filename="profile-voice-introduction.m4a"','Cache-Control':'no-store, private','Content-Length':response.headers.get('content-length'),'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});
  if(voiceContent&&response.ok&&response.headers.get('content-type')==='audio/mp4')return streamResult(Readable.fromWeb(response.body),{'Content-Type':'audio/mp4','Content-Disposition':'inline; filename="voice-message.m4a"','Cache-Control':'no-store, private','Content-Length':response.headers.get('content-length'),'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});
  if(chatPhotoContent&&response.ok&&response.headers.get('content-type')==='image/webp')return streamResult(Readable.fromWeb(response.body),{'Content-Type':'image/webp','Content-Disposition':'inline; filename="conversation-photo.webp"','Cache-Control':'no-store, private','Content-Length':response.headers.get('content-length'),'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; sandbox"});
  const value=await response.json();
  if(!response.ok)throw new DomainError(response.status,value.error||'Request failed');
  if(route[1]==='profiles'&&['/profiles','/profiles/discovery'].includes(pathname)&&req.method==='GET'){
   const paged=pathname==='/profiles/discovery';
   // Discovery fails closed if safety exclusions cannot be checked.
   let exclusions;
   try{const safety=await fetch(origins.relationships+'/internal/exclusions',{headers,signal:AbortSignal.timeout(1500)});if(!safety.ok)throw new Error();exclusions=await safety.json();}catch{throw new DomainError(503,'Member discovery is unavailable while safety controls cannot be checked');}
   let visible=(paged?value.items:value).filter(profile=>!exclusions.includes(profile.id));
   const trustVisible=new Set(await platformVisible(req,visible.map(profile=>profile.id)));
   visible=visible.filter(profile=>trustVisible.has(profile.id));
   try{
    const serviceHeaders={'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'gateway-service',scope:'gateway',account:current.sub})};
    const entitlementResponse=await fetch(origins.membership+'/internal/entitlements',{headers:serviceHeaders,signal:AbortSignal.timeout(1000)});if(!entitlementResponse.ok)throw new Error();
    const entitlements=await entitlementResponse.json();
    const filters=discoveryFilters;
    for(const key of url.searchParams.keys())if(![...filters,'after'].includes(key))throw new DomainError(400,'Unknown discovery filter');
    for(const key of filters){const query=url.searchParams.get(key)?.trim();if(!query)continue;if(query.length>100)throw new DomainError(400,'Filter too long');if(key!=='city'&&!entitlements.advancedFilters)throw new DomainError(403,'Advanced discovery filters require Solace Plus or above');visible=visible.filter(p=>(p.details?.[key]||'').toLowerCase().includes(query.toLowerCase()));}
    const usage=await fetch(origins.membership+'/internal/consume',{method:'POST',headers:serviceHeaders,body:JSON.stringify({feature:'discovery',references:visible.map(p=>p.id)}),signal:AbortSignal.timeout(1000)});if(!usage.ok)throw new Error();const allowance=await usage.json();
    const allowed=new Set(allowance.allowed);
    const cutoff=paged?visible.findIndex(profile=>!allowed.has(profile.id)):-1;
    const items=visible.filter(profile=>allowed.has(profile.id));
    if(visible.length&&!items.length)throw new DomainError(403,'Your daily profile discovery limit is reached. It resets at 00:00 UTC.');
    if(paged)return{
     items,nextCursor:cutoff<0?value.nextCursor:visible[cutoff-1]?.cursor??url.searchParams.get('after')??'0',
     quotaLimited:cutoff>=0,remaining:allowance.remaining,limit:allowance.limit,resetsAt:allowance.resetsAt,
    };
    return items;
   }catch(e){if(e.status)throw e;throw new DomainError(503,'Discovery limits cannot be checked right now. Your profile and safety tools remain available.');}
  }
  const deviceHeaders=deviceCookieResponse(route[1]==='auth'?pathname:'',req.method,response);
  if(deviceHeaders['Set-Cookie'])return streamResult(Readable.from([JSON.stringify(value)]),deviceHeaders,response.status);
  return value;
 }catch(e){if(e.status)throw e;throw new DomainError(503,`${route[1]} is temporarily unavailable. Other services remain accessible.`);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)serve(Number(process.env.PORT||4100),gatewayHandler,{requestTimeout:120000,accountProxy:true});

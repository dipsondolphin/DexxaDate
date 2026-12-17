import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
process.env.TOKEN_SECRET='isolated-platform-gateway-test-signing-key-with-at-least-48-characters';
const {platformGateway,platformMemberAccess,platformClientAddress,platformOrigin}=await import('../services/platform-gateway.mjs');
const {serve}=await import('../services/runtime.mjs');
function request(body=''){const req=Readable.from([Buffer.from(body)]);req.method=body?'POST':'GET';req.headers={};req.socket={remoteAddress:'127.0.0.1'};req.solaceActor={sub:'qa'};return req;}
test('platform bridge is opt-in and closes internal/service routes',async()=>{
 process.env.PLATFORM_ENABLED='false';await assert.rejects(platformGateway(request(),new URL('https://example.test/api/platform/verification')),e=>e.status===503);
 process.env.PLATFORM_ENABLED='true';await assert.rejects(platformGateway(request(),new URL('https://example.test/api/platform/internal/verification/tickets/consume')),e=>e.status===404);
 const req=request();req.solaceActor.scope='service';await assert.rejects(platformGateway(req,new URL('https://example.test/api/platform/verification')),e=>e.status===403);
});
test('signed webhooks retain raw bytes and cannot supply an internal route',async()=>{
 process.env.PLATFORM_API_URL='http://127.0.0.1:4202';const old=global.fetch;let capture;
 global.fetch=async(url,init)=>{capture={url,init};return Response.json({received:true});};
 try{
  const raw=' { "event" : "charge.success" } ',req=request(raw);req.headers['paystack-signature']='qa-signed-hash';req.headers['x-paystack-signature']='qa-legacy-hash';
  const response=await platformGateway(req,new URL('https://example.test/api/platform/billing/webhooks/paystack'));
  assert.equal(response.status,200);assert.equal(capture.init.body.toString(),raw);assert.equal(capture.init.headers['paystack-signature'],'qa-signed-hash');
  assert.equal(capture.init.headers['x-paystack-signature'],'qa-legacy-hash');
  assert.equal(capture.url,'http://127.0.0.1:4202/billing/webhooks/paystack');
 }finally{global.fetch=old;}
});

test('private Docker service origins require an exact, single-label allowlist entry',()=>{
 const previous=process.env.PLATFORM_API_URL;
 try{
  process.env.PLATFORM_API_URL='http://platform-core-api:4202';delete process.env.PLATFORM_HTTP_SERVICE_HOSTS;
  assert.throws(platformOrigin,e=>e.status===503);
  process.env.PLATFORM_HTTP_SERVICE_HOSTS='platform-core-api';assert.equal(platformOrigin(),'http://platform-core-api:4202');
  for(const value of ['http://platform-core-api.evil.test:4202','http://user:password@platform-core-api:4202','http://platform-core-api:4202/internal','http://192.168.1.2:4202','http://platform-core-api:4202/?secret=x','not a URL']){
   process.env.PLATFORM_API_URL=value;assert.throws(platformOrigin,e=>e.status===503);
  }
 }finally{process.env.PLATFORM_API_URL=previous;delete process.env.PLATFORM_HTTP_SERVICE_HOSTS;}
});

test('unusable safety responses fail closed as temporary service failures',async()=>{
 const old=global.fetch;process.env.TRUST_ENFORCEMENT_ENABLED='true';
 try{
  for(const response of [Response.json(null),Response.json({allowed:'true'}),new Response('not JSON')]){
   global.fetch=async()=>response;await assert.rejects(platformMemberAccess(request()),e=>e.status===503);
  }
  global.fetch=async()=>Response.json({allowed:false});await assert.rejects(platformMemberAccess(request()),e=>e.status===403);
 }finally{global.fetch=old;delete process.env.TRUST_ENFORCEMENT_ENABLED;}
});
test('member safety enforcement fails closed when the new service cannot be reached',async()=>{
 process.env.TRUST_ENFORCEMENT_ENABLED='true';const old=global.fetch;global.fetch=async()=>{throw Error('unavailable');};
 try{await assert.rejects(platformMemberAccess(request()),e=>e.status===503);}finally{global.fetch=old;delete process.env.TRUST_ENFORCEMENT_ENABLED;}
});
test('IP quotas only accept a forwarded address from an explicitly trusted edge',()=>{
 process.env.PLATFORM_TRUSTED_PROXY_IPS='10.0.0.8';process.env.PLATFORM_CLIENT_IP_HEADER='x-real-ip';
 const req=request();req.headers['x-real-ip']='8.8.8.8';assert.equal(platformClientAddress(req),'127.0.0.1');
 req.socket.remoteAddress='::ffff:10.0.0.8';assert.equal(platformClientAddress(req),'8.8.8.8');
 req.headers['x-real-ip']='8.8.8.8, 1.1.1.1';assert.equal(platformClientAddress(req),'::ffff:10.0.0.8');
 delete process.env.PLATFORM_TRUSTED_PROXY_IPS;delete process.env.PLATFORM_CLIENT_IP_HEADER;
});
test('RevenueCat Authorization is forwarded as provider authentication instead of parsed as a member token',async()=>{
 process.env.PLATFORM_ENABLED='true';const old=global.fetch;global.fetch=async(url,init)=>{assert.equal(init.headers.Authorization,'Bearer qa-provider-webhook-secret');return Response.json({received:true});};
 const server=serve(0,platformGateway,{accountProxy:true});
 try{
  await new Promise(resolve=>server.listening?resolve():server.once('listening',resolve));const port=server.address().port;
  const response=await old('http://127.0.0.1:'+port+'/api/platform/billing/webhooks/revenuecat',{method:'POST',headers:{Authorization:'Bearer qa-provider-webhook-secret','Content-Type':'application/json','x-revenuecat-webhook-signature':'qa-hmac'},body:'{}'});
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{received:true});
 }finally{global.fetch=old;await new Promise(resolve=>server.close(resolve));}
});

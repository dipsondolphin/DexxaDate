import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomBytes,randomUUID} from 'node:crypto';
process.env.TOKEN_SECRET=randomBytes(48).toString('hex');
const {serve,sign,verify}=await import('../services/runtime.mjs');
let auth,upstream,gateway,url,token,claims,revoked=false,safety={allowed:true},unavailable=false;
let upstreamCalls=0,legacyCalls=0,callback;
const listen=async(server)=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return 'http://127.0.0.1:'+server.address().port;};
const respond=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const body=async(req)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);return Buffer.concat(chunks);};
before(async()=>{
 claims={sub:randomUUID(),sid:randomBytes(32).toString('base64url'),exp:Math.floor(Date.now()/1000)+600,gender:'woman',verified:true,mfaEnabled:false,mfaMethod:null};token=sign(claims);
 auth=createServer(async(req,res)=>{
  const service=verify(req.headers.authorization?.slice(7));assert.equal(service.scope,'session-check');
  const data=JSON.parse(await body(req));respond(res,revoked||data.token!==token?401:200,claims);
 });
 process.env.AUTH_URL=await listen(auth);
 upstream=createServer(async(req,res)=>{
  upstreamCalls++;
  if(unavailable)return respond(res,503,{error:'unavailable'});
  if(req.url==='/billing/webhooks/paystack'){callback={raw:await body(req),modern:req.headers['paystack-signature'],legacy:req.headers['x-paystack-signature']};return respond(res,200,{received:true});}
  if(req.headers.authorization!=='Bearer '+token)return respond(res,401,{});
  if(req.url==='/verification/access')return respond(res,200,safety);
  if(req.url==='/verification')return respond(res,200,{memberId:claims.sub});
  if(req.url==='/connections'){legacyCalls++;return respond(res,200,[]);}
  if(req.url==='/profiles/me')return respond(res,200,{owner:claims.sub});
  return respond(res,404,{});
 });
 process.env.PLATFORM_API_URL=await listen(upstream);process.env.RELATIONSHIP_URL=process.env.PLATFORM_API_URL;process.env.PROFILE_URL=process.env.PLATFORM_API_URL;
 process.env.PLATFORM_ENABLED='true';process.env.TRUST_ENFORCEMENT_ENABLED='true';
 const {gatewayHandler}=await import('../services/gateway.mjs');gateway=serve(0,gatewayHandler,{accountProxy:true});
 await new Promise(resolve=>gateway.listening?resolve():gateway.once('listening',resolve));url='http://127.0.0.1:'+gateway.address().port;
});
after(async()=>{for(const server of [gateway,upstream,auth])if(server)await new Promise(resolve=>server.close(resolve));});
const member=(path,options={})=>fetch(url+path,{...options,headers:{Authorization:'Bearer '+token,...options.headers}});

test('actual gateway bridges an active account but denies anonymous, service and internal-route access',async()=>{
 assert.equal((await fetch(url+'/api/platform/verification')).status,401);
 const service=sign({sub:'qa-service',scope:'service'});assert.equal((await fetch(url+'/api/platform/verification',{headers:{Authorization:'Bearer '+service}})).status,403);
 let response=await member('/api/platform/verification');assert.equal(response.status,200);assert.deepEqual(await response.json(),{memberId:claims.sub});
 assert.equal((await member('/api/platform/internal/verification/tickets/consume')).status,404);
});
test('revocation is checked before forwarding a member request to the new service',async()=>{
 const before=upstreamCalls;revoked=true;
 try{assert.equal((await member('/api/platform/verification')).status,401);assert.equal(upstreamCalls,before);}finally{revoked=false;}
});
test('new safety restrictions stop legacy relationship access while own profile remains accessible',async()=>{
 safety={allowed:false};const before=legacyCalls;
 try{
  assert.equal((await member('/api/relationships/connections')).status,403);assert.equal(legacyCalls,before);
  const response=await member('/api/profiles/me');assert.equal(response.status,200);assert.equal((await response.json()).owner,claims.sub);
 }finally{safety={allowed:true};}
 assert.equal((await member('/api/relationships/connections')).status,200);
});
test('new safety outages and invalid decisions cannot silently reopen old relationship routes',async()=>{
 const before=legacyCalls;
 try{
  unavailable=true;assert.equal((await member('/api/relationships/connections')).status,503);unavailable=false;
  safety={allowed:'true'};assert.equal((await member('/api/relationships/connections')).status,503);assert.equal(legacyCalls,before);
 }finally{unavailable=false;safety={allowed:true};}
});
test('both Paystack header formats and exact bytes survive the full gateway without a member login',async()=>{
 const raw=' { "event" : "charge.success", "data" : { "id": 17 } }\n';
 const response=await fetch(url+'/api/platform/billing/webhooks/paystack',{method:'POST',headers:{'Content-Type':'application/json','paystack-signature':'t=fixture,v1=whk_fixture:modern','x-paystack-signature':'legacy-fixture'},body:raw});
 assert.equal(response.status,200);assert.deepEqual(callback.raw,Buffer.from(raw));assert.equal(callback.modern,'t=fixture,v1=whk_fixture:modern');assert.equal(callback.legacy,'legacy-fixture');
});

import https from 'node:https';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {parseArgs} from 'node:util';
import {isPrivateIPv4} from './check-core-release.mjs';
const {values}=parseArgs({options:{'core-origin':{type:'string'},'portal-origin':{type:'string'},'ca-file':{type:'string'},report:{type:'string'},help:{type:'boolean'}}});
if(values.help){console.log('Usage: node scripts/check-lan-auth.mjs --core-origin HTTPS_LAN_URL --portal-origin HTTPS_LAN_URL --ca-file PUBLIC_CA_BUNDLE [--report PRIVATE_RESULT_PATH] < PRIVATE_QA_CREDENTIAL_JSON');process.exit(0);}
function lanOrigin(value){
 let url;try{url=new URL(value);}catch{throw Error('Provide an HTTPS LAN origin');}
 if(url.protocol!=='https:'||(!isPrivateIPv4(url.hostname)&&!['127.0.0.1','localhost'].includes(url.hostname))||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Use an HTTPS LAN origin without credentials or paths');
 return url.origin;
}
const core=lanOrigin(values['core-origin']),portal=lanOrigin(values['portal-origin']);
if(!values['ca-file'])throw Error('Provide the public CA bundle; certificate verification is required');
let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>16384)throw Error('QA credential input too large');}
let supplied;try{supplied=JSON.parse(input);}catch{throw Error('Provide valid QA credential JSON on standard input');}input='';
assert(typeof supplied.email==='string'&&typeof supplied.password==='string'&&supplied.password.length>0&&supplied.password.length<=512,'Provide QA email and password on standard input');
const credentials={email:supplied.email,password:supplied.password};supplied=undefined;
assert(/@(?:[a-z0-9.-]+\.)?example\.test$/i.test(credentials.email),'Use a fictional QA account');
const agent=new https.Agent({ca:await readFile(values['ca-file']),keepAlive:true});
const results=[],pending=[];let coreToken,cookie,portalToken,burst;
async function request(origin,path,{method='GET',body,headers={}}={}){
 const payload=body===undefined?undefined:JSON.stringify(body);const start=performance.now();
 return await new Promise((resolve,reject)=>{
  const req=https.request(origin+path,{agent,method,headers:{'Content-Type':'application/json',...headers,...(payload?{'Content-Length':Buffer.byteLength(payload)}:{})},timeout:12000},res=>{
   let text='';res.setEncoding('utf8');res.on('data',chunk=>{text+=chunk;if(text.length>1048576)res.destroy(Error('Response too large'));});res.on('error',reject);
   res.on('end',()=>{let data;try{data=JSON.parse(text);}catch{}resolve({status:res.statusCode,data,headers:res.headers,ms:performance.now()-start});});
  });req.on('timeout',()=>req.destroy(Error('Request timeout')));req.on('error',reject);req.end(payload);
 });
}
function check(name,condition){results.push({name,passed:!!condition});console.log((condition?'PASS ':'FAIL ')+name);}
try{
 let response=await request(core,'/api/auth/login',{method:'POST',body:{...credentials,deviceLabel:'Cloud readiness QA'}});
 if(response.data?.mfaRequired){pending.push('QA account requires an authenticator; authenticated checks not completed');}
 else{
  check('core QA sign-in',response.status===200&&typeof response.data?.token==='string');
  if(typeof response.data?.token!=='string')throw Error('QA sign-in unavailable');coreToken=response.data.token;
  for(const [name,path] of [['profile','/api/profiles/me'],['media gallery','/api/profiles/me/media'],['connections','/api/relationships/connections'],['inbox','/api/relationships/conversations'],['membership','/api/membership/me'],['referral wallet','/api/referrals/me'],['notification preferences','/api/relationships/notification-preferences'],['session list','/api/auth/sessions'],['MFA status','/api/auth/mfa'],['email status','/api/auth/email/status']]){
   response=await request(core,path,{headers:{Authorization:'Bearer '+coreToken}});check('authenticated '+name,response.status===200);
  }
  response=await request(core,'/api/relationships/staff/me',{headers:{Authorization:'Bearer '+coreToken}});check('ordinary member denied core staff access',response.status===403);
  response=await request(portal,'/api/session/login',{method:'POST',headers:{Origin:portal},body:credentials});
  cookie=(response.headers['set-cookie']??[]).map(value=>value.split(';')[0]).join('; ');
  portalToken=(response.headers['set-cookie']??[]).find(value=>value.startsWith('solace_portal_session='))?.split(';')[0].slice('solace_portal_session='.length);
  check('portal sign-in through existing account authority',response.status===200&&!!portalToken);
  check('portal session is Secure/HttpOnly/SameSite',!!(response.headers['set-cookie']??[]).find(value=>value.startsWith('solace_portal_session=')&&/; Secure/i.test(value)&&/; HttpOnly/i.test(value)&&/; SameSite=strict/i.test(value)));
  if(portalToken){
   for(const [name,path,status] of [['profile bridge','/api/member/profile',200],['contact verification','/api/verification/contact',200],['verification status','/api/verification',200],['billing authority','/api/billing/me',200],['billing catalogue','/api/billing/catalog?country=NG&currency=NGN',200],['staff restriction','/api/admin/trust',403],['internal-route restriction','/api/internal/verification/tickets/consume',404]]){
    response=await request(portal,path,{headers:{Cookie:cookie}});check('portal '+name,response.status===status);
   }
   response=await request(portal,'/api/session/logout',{method:'POST',headers:{Origin:portal,Cookie:cookie},body:{}});check('portal logout',response.status===200);
   response=await request(core,'/api/profiles/me',{headers:{Authorization:'Bearer '+portalToken}});check('portal logout revokes upstream session',response.status===401);if(response.status===401){portalToken=undefined;cookie=undefined;}
  }
  const samples=[];let index=0;const paths=['/api/profiles/me','/api/relationships/conversations','/api/membership/me','/api/auth/mfa'];
  await Promise.all(Array.from({length:4},async()=>{while(index<32){const n=index++;const result=await request(core,paths[n%paths.length],{headers:{Authorization:'Bearer '+coreToken}});samples.push(result);}}));
  check('32 authenticated reads at four concurrent clients',samples.length===32&&samples.every(sample=>sample.status===200));
  const timings=samples.map(sample=>sample.ms).sort((a,b)=>a-b);burst={authenticatedRequests:samples.length,concurrency:4,p50Ms:Math.round(timings[16]*100)/100,p95Ms:Math.round(timings[29]*100)/100};console.log(JSON.stringify(burst));
  response=await request(core,'/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+coreToken},body:{}});check('core logout',response.status===200);
  response=await request(core,'/api/profiles/me',{headers:{Authorization:'Bearer '+coreToken}});check('revoked core session denied',response.status===401);if(response.status===401)coreToken=undefined;
 }
}catch(error){pending.push(error.message);console.log('INCOMPLETE '+error.message);}
finally{
 if(cookie)await request(portal,'/api/session/logout',{method:'POST',headers:{Origin:portal,Cookie:cookie},body:{}}).catch(()=>{});
 if(portalToken)await request(core,'/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+portalToken},body:{}}).catch(()=>{});
 if(coreToken)await request(core,'/api/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+coreToken},body:{}}).catch(()=>{});
 agent.destroy();
 const report={checkedAt:new Date().toISOString(),scope:'Fictional QA account; read-only APIs plus test-session login/logout; no identity bypass or financial changes',results,pending,burst};
 if(values.report)await writeFile(values.report,JSON.stringify(report,null,2)+'\n');
 process.exitCode=results.some(result=>!result.passed)?1:pending.length?2:0;
}

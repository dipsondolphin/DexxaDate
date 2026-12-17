import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {cp} from 'node:fs/promises';
let calls=0;
const backend=createServer(async(req,res)=>{
 calls++;res.setHeader('Content-Type','application/json');
 if(req.url==='/api/auth/login')return res.end(JSON.stringify({token:'qa-private-member-session',expiresIn:600}));
 if(req.url==='/verification')return res.end(JSON.stringify({environment:'SANDBOX',tiers:[],badges:{photoVerified:false,idVerified:false},canReview:false}));
 if(req.url==='/internal/verification/tickets/consume')return res.end(JSON.stringify({authorization:'Bearer qa-private-camera-session',purpose:'IDENTITY'}));
 if(req.url==='/api/auth/logout')return res.end('{}');
 res.statusCode=404;res.end('{}');
});
await new Promise(resolve=>backend.listen(0,'127.0.0.1',resolve));
const privateOrigin='http://127.0.0.1:'+backend.address().port,port=4209,origin='http://127.0.0.1:'+port;
await cp('.next/static','.next/standalone/.next/static',{recursive:true});
const child=spawn(process.execPath,['.next/standalone/server.js'],{
 env:{...process.env,PORT:String(port),HOSTNAME:'127.0.0.1',APP_PUBLIC_ORIGIN:origin,MEMBER_API_ORIGIN:privateOrigin,PLATFORM_API_ORIGIN:privateOrigin,TRUST_HANDOFF_INTERNAL_SECRET:'qa-handoff-secret-not-a-real-secret'},stdio:'ignore'});
try{
 let ready=false;
 for(let i=0;i<80;i++){if(child.exitCode!==null)throw Error('Portal exited');try{if((await fetch(origin)).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
 assert(ready,'Portal must start');
 let response=await fetch(origin);const html=await response.text();assert(html.includes('DexxaDate'));assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 const assets=[...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"?]+)/g)].map(match=>match[1]);assert(assets.length>0);
 for(const asset of new Set(assets))assert.equal((await fetch(origin+asset)).status,200);
 assert.equal((await fetch(origin+'/api/verification')).status,401);
 assert.equal((await fetch(origin+'/api/session/login',{method:'POST',headers:{Origin:'https://untrusted.example','Content-Type':'application/json'},body:'{}'})).status,403);
 response=await fetch(origin+'/api/session/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'qa@example.test',password:'fictional-password'})});
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{signedIn:true});
 const cookies=response.headers.getSetCookie(),session=cookies.find(c=>c.startsWith('solace_portal_session='));assert(session.includes('HttpOnly'));assert(session.includes('SameSite=strict'));
 const cookie=cookies.map(c=>c.split(';')[0]).join('; ');
 response=await fetch(origin+'/api/verification',{headers:{cookie}});assert.equal(response.status,200);assert.equal((await response.json()).environment,'SANDBOX');
 const before=calls;assert.equal((await fetch(origin+'/api/internal/verification/tickets/consume',{headers:{cookie}})).status,404);assert.equal(calls,before);
 response=await fetch(origin+'/api/billing/me',{headers:{cookie:'solace_portal_session=qa; solace_portal_scope=camera'}});assert.equal(response.status,403);
 assert((await (await fetch(origin+'/camera')).text()).includes('A real you.'));assert((await (await fetch(origin+'/identity')).text()).includes('Checked privately.'));
 response=await fetch(origin+'/api/session/logout',{method:'POST',headers:{cookie,Origin:origin,'Content-Type':'application/json'},body:'{}'});assert.equal(response.status,200);assert(response.headers.getSetCookie().some(c=>c.startsWith('solace_portal_session=;')));
 console.log('PASS: portal render, private cookies, CSRF, restricted camera scope, internal-route isolation, camera/ID pages and logout.');
}finally{child.kill('SIGTERM');await once(child,'exit').catch(()=>{});await new Promise(r=>backend.close(r));}

// Explicit, isolated browser QA only. Never import this into the application.
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {hotp} from '../services/mfa-crypto.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {billingFixture} from './billing-fixture.mjs';
if(!process.argv.includes('--start-fictional-billing-preview'))throw Error('Explicit fictional browser QA flag required');
const root=await mkdtemp(path.join(tmpdir(),'solace-billing-browser-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],settled=new Set(),base=20600;
const names=['gateway','auth','relationships','profiles','referrals','membership','global','hospitality','web','provider'],ports=Object.fromEntries(names.map((name,i)=>[name,base+i]));
const fake=await billingFixture({port:ports.provider,mode:'test'});
const fx=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(req.url==='/health'?{status:'ok'}:{base:'USD',currency:new URL(req.url,'http://fictional').searchParams.get('currency'),rate:1500,date:new Date().toISOString().slice(0,10),source:'https://fictional-fx.example',stale:false}));});await new Promise(r=>fx.listen(ports.global,'127.0.0.1',r));
const env={...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,MEDIA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:'+ports.web,HOST:'127.0.0.1',GATEWAY_URL:'http://127.0.0.1:'+ports.gateway,...Object.fromEntries(Object.entries(ports).filter(([n])=>!['gateway','web','provider'].includes(n)).map(([n,p])=>[(n==='relationships'?'RELATIONSHIP':n==='profiles'?'PROFILE':n==='referrals'?'REFERRAL':n.toUpperCase())+'_URL','http://127.0.0.1:'+p]))};
for(const name of ['auth','relationships','profiles','referrals','membership','hospitality','gateway','web','billing-worker']){
 const c=spawn(process.execPath,[...(name==='membership'?['--import','./tests/billing-http-fixture.mjs']:[]),name==='web'?'server.mjs':name==='billing-worker'?'scripts/billing-worker.mjs':`services/${name}.mjs`,...(name==='billing-worker'?['--watch']:[])],{windowsHide:true,stdio:'ignore',env:{...env,PORT:String(ports[name]||0),WEB_PORT:String(ports.web),DB_PATH:path.join(root,name+'.sqlite'),...(name==='membership'?{BILLING_MODE:'test',BILLING_LIVE_ENABLED:'false',BILLING_USD_ENABLED:'true',BILLING_STRIPE_RECURRING_ENABLED:'true',BILLING_COUNTRIES:'NG,US,GB',BILLING_PUBLIC_URL:'https://solace.example',BILLING_ENCRYPTION_KEY:key,SOLACE_BILLING_HTTP_FIXTURE:'http://127.0.0.1:'+ports.provider,...fake.keys}:{})}});children.push(c);
 if(name==='billing-worker')continue;
 let started=false;for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+ports[name]+(name==='web'?'/':'/health'))).ok){started=true;break;}}catch{}if(c.exitCode!==null)throw Error('Fictional service failed');await new Promise(r=>setTimeout(r,25));}if(!started)throw Error('Fictional preview startup timed out');
}
const email='billing-browser@example.test',password='Fictional-billing-browser-2026!';
const registered=await fetch('http://127.0.0.1:'+ports.web+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,age:30,gender:'woman'})});if(!registered.ok)throw Error('Fictional preview registration failed');
if(process.argv.includes('--staff')){
 const baseUrl='http://127.0.0.1:'+ports.web;
 const session=await registered.json(),account=JSON.parse(Buffer.from(session.token.split('.')[0],'base64url')).sub;
 async function call(route,body,token=session.token){
  const response=await fetch(baseUrl+'/api/'+route,{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),
  });
  if(!response.ok)throw Error('Fictional setup failed for '+route+': '+response.status);
  return response.json();
 }
 const quote=await call('membership/checkout-intents',{provider:'stripe',plan:'plus',cycle:'monthly',country:'NG',currency:'USD'});
 const order=await call('membership/billing/orders',{
  quoteId:quote.id,clientId:'60e2a63a-f946-42e5-9f00-cab1fe6f94fe',billingMode:'prepaid',consent:true,
  noticeVersion:(await fetch(baseUrl+'/api/membership/billing',{headers:{Authorization:'Bearer '+session.token}}).then(r=>r.json())).noticeVersion,password,
 });
 // Drive the same worker route as the background process, with the local provider fixture.
 const {fixtureToken}=await import('./identity-fixture.mjs');
 const worker=fixtureToken(root,secret,{sub:'billing-worker',scope:'billing-worker'});
 async function tick(){
  return fetch('http://127.0.0.1:'+ports.membership+'/internal/billing/run',{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+worker},body:'{}',
  });
 }
 let checkout;
 for(let i=0;i<20&&!checkout;i++){
  await tick();
  checkout=[...fake.sessions.values()].find(row=>row.client_reference_id===order.id);
  if(!checkout)await new Promise(resolve=>setTimeout(resolve,100));
 }
 if(!checkout)throw Error('Fictional checkout was not prepared');
 settled.add(checkout.id);
 const paid=fake.paid('stripe',order.id);
 const event=await fake.event(baseUrl,'stripe','checkout.session.completed',paid);
 if(event.status!==200)throw Error('Fictional payment event failed');
 const membership=new DatabaseSync(path.join(root,'membership.sqlite'));
 let payment;
 for(let i=0;i<20&&!payment;i++){
  await tick();
  payment=membership.prepare('SELECT provider_ref,paid_at FROM billing_periods WHERE order_id=?').get(order.id);
  if(!payment)await new Promise(resolve=>setTimeout(resolve,100));
 }
 membership.close();
 if(!payment)throw Error('Fictional payment was not recorded');
 const dispute=await fake.event(baseUrl,'stripe','charge.dispute.created',{id:'dp_browser_staff_fixture',payment_intent:payment.provider_ref});
 if(dispute.status!==200)throw Error('Fictional dispute failed');
 const setup=await call('auth/mfa/setup',{password});
 // Enable using the previous valid TOTP step so current-step browser sign-in is available immediately.
 await call('auth/mfa/enable',{password,code:hotp(setup.secret,Math.floor(Date.now()/30000)-1)});
 const relationships=new DatabaseSync(path.join(root,'relationships.sqlite'));
 relationships.prepare("INSERT INTO staff_members VALUES(?,'admin',?)").run(account,new Date().toISOString());
 relationships.close();
 const {writeFile}=await import('node:fs/promises');
 await writeFile(path.join('.local','billing-staff-browser-fixture.json'),JSON.stringify({order:order.id,day:payment.paid_at.slice(0,10),totpSeed:setup.secret,root}));
}
// Simulate confirmation without contacting a real checkout host or collecting card details.
const timer=setInterval(async()=>{for(const s of fake.sessions.values()){if(s.status==='open'&&!settled.has(s.id)){settled.add(s.id);const paid=fake.paid('stripe',s.client_reference_id);await fake.event('http://127.0.0.1:'+ports.web,'stripe','checkout.session.completed',paid);}}},8000);
let stopping=false;async function stop(){if(stopping)return;stopping=true;clearInterval(timer);const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);await new Promise(r=>fake.server.close(r));await new Promise(r=>fx.close(r));if(!path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-billing-browser-'))throw Error('Unsafe test cleanup path');await rm(root,{recursive:true,force:true});process.exit();}
process.on('SIGINT',()=>{void stop();});process.on('SIGTERM',()=>{void stop();});
console.log('Fictional billing browser preview: http://127.0.0.1:'+ports.web+' · '+email+' · '+password);

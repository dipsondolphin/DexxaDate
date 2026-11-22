// Explicit conversation-photo browser QA only. No real capture devices are used. No production verification bypass is provided.
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fixtureToken} from './identity-fixture.mjs';
import {base32,sealSecret,hotp} from '../services/mfa-crypto.mjs';
if(!process.argv.includes('--start-fictional-chat-photo-preview'))throw Error('Explicit fictional browser QA flag required');
const root=await mkdtemp(path.join(tmpdir(),'solace-chat-photo-browser-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],base=21400;
const names=['gateway','auth','relationships','profiles','referrals','membership','global','hospitality','web'],ports=Object.fromEntries(names.map((name,i)=>[name,base+i]));
const fx=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(req.url==='/health')res.end('{"status":"ok"}');else res.writeHead(503).end('{"error":"Fictional preview: FX unavailable"}');});await new Promise(r=>fx.listen(ports.global,'127.0.0.1',r));
const env={...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,MEDIA_ENCRYPTION_KEY:key,PRIVACY_EXPORT_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:'+ports.web,HOST:'127.0.0.1',IDENTITY_MODE:'off',BILLING_MODE:'off',BILLING_LIVE_ENABLED:'false',GATEWAY_URL:'http://127.0.0.1:'+ports.gateway,...Object.fromEntries(Object.entries(ports).filter(([n])=>!['gateway','web'].includes(n)).map(([n,p])=>[(n==='relationships'?'RELATIONSHIP':n==='profiles'?'PROFILE':n==='referrals'?'REFERRAL':n.toUpperCase())+'_URL','http://127.0.0.1:'+p]))};
for(const name of ['auth','relationships','profiles','referrals','membership','hospitality','gateway','web']){
 const c=spawn(process.execPath,[name==='web'?'server.mjs':`services/${name}.mjs`],{windowsHide:true,stdio:'ignore',env:{...env,PORT:String(ports[name]),WEB_PORT:String(ports.web),DB_PATH:path.join(root,name+'.sqlite'),...(name==='relationships'?{CALLS_MODE:'off',VOICE_ENCRYPTION_KEY:key,CHAT_PHOTO_ENCRYPTION_KEY:key}:{}),...(name==='web'?{WEB_STATIC_ROOT:path.resolve('dist')}:{})}});children.push(c);
 let started=false;for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+ports[name]+(name==='web'?'/':'/health'))).ok){started=true;break;}}catch{}if(c.exitCode!==null)throw Error('Fictional service failed');await new Promise(r=>setTimeout(r,25));}if(!started)throw Error('Fictional preview startup timed out');
}
const password='Fictional-chat-photo-browser-2026!';
async function call(route,token,body,method=body?'POST':'GET'){const response=await fetch('http://127.0.0.1:'+ports.web+'/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error('Fictional preview request failed: '+route);return data;}
const members=[];for(const [email,name,gender] of [['maya.photos@example.test','Maya Cole','woman'],['elias.photos@example.test','Elias Reed','man']]){
 const session=await call('auth/register',null,{email,password,gender,age:30}),id=JSON.parse(Buffer.from(session.token.split('.')[0],'base64url')).sub;
 fixtureToken(root,secret,{sub:id,gender,verified:true});const login=await call('auth/login',null,{email,password});await call('profiles/me',login.token,{name,bio:'Fictional private conversation photo QA member. Thoughtful conversations, shared curiosity and slow Sundays.',details:{city:'Lagos'},sharedFields:['city']},'PUT');members.push({id,token:login.token});
}
const reviewerSession=await call('auth/register',null,{email:'reviewer.photos@example.test',password,gender:'woman',age:30}),reviewer=JSON.parse(Buffer.from(reviewerSession.token.split('.')[0],'base64url')).sub;fixtureToken(root,secret,{sub:reviewer,mfa:true});const reviewerSecret=base32(randomBytes(20));process.env.MFA_ENCRYPTION_KEY=key;const authDb=new DatabaseSync(path.join(root,'auth.sqlite'));authDb.prepare('UPDATE mfa_factors SET secret=? WHERE account=?').run(sealSecret(reviewer,reviewerSecret),reviewer);authDb.close();
const db=new DatabaseSync(path.join(root,'relationships.sqlite'));db.prepare("INSERT INTO connections(id,initiator,recipient,status) VALUES('browser-live-thread',?,?,'accepted')").run(members[0].id,members[1].id);db.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(reviewer,'admin',new Date().toISOString());db.close();
await call('relationships/connections/browser-live-thread/messages',members[0].token,{text:'Hi Elias, I liked what you said about slow Sundays. What does your perfect weekend look like?',clientId:'fictional-browser-first-message'});
let stopping=false;async function stop(){if(stopping)return;stopping=true;const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);fx.closeAllConnections();await new Promise(r=>fx.close(r));if(!path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-chat-photo-browser-'))throw Error('Unsafe fixture cleanup path');await rm(root,{recursive:true,force:true});process.exit();}
process.on('SIGINT',()=>{void stop();});process.on('SIGTERM',()=>{void stop();});process.stdin.setEncoding('utf8');process.stdin.on('data',data=>{if(data.trim()==='stop')void stop();else if(data.trim()==='code')console.log('Fictional reviewer current authenticator code: '+hotp(reviewerSecret,Math.floor(Date.now()/30000)));});
console.log('Fictional conversation-photo browser preview: http://127.0.0.1:'+ports.web+' · maya.photos@example.test / elias.photos@example.test / reviewer.photos@example.test · '+password);

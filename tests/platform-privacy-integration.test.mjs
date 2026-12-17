import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {randomBytes,randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {fixtureToken} from './identity-fixture.mjs';
import {hotp} from '../services/mfa-crypto.mjs';
import {accountFingerprint} from '../services/erasure-fence.mjs';
import {platformExportDatasets} from '../services/platform-privacy.mjs';
import {readFile} from 'node:fs/promises';

// Cross-stack: existing account services coordinate export/erasure with the real NestJS/PostgreSQL platform.
// Requires a disposable database (the platform test database) and a built platform (platform/dist).
const database=process.env.PLATFORM_PRIVACY_TEST_DATABASE_URL;

test('platform export dataset names match the platform participant',async()=>{
 const source=await readFile(new URL('../platform/src/privacy.ts',import.meta.url),'utf8');
 const block=source.slice(source.indexOf('export const exportDatasets'),source.indexOf('};',source.indexOf('export const exportDatasets')));
 assert.deepEqual([...block.matchAll(/^\s{2}(\w+):\s*`/gm)].map(m=>m[1]),platformExportDatasets);
});

test('account export and erasure include the new PostgreSQL platform',{timeout:120000,skip:database?false:'set PLATFORM_PRIVACY_TEST_DATABASE_URL to a disposable PostgreSQL database'},async t=>{
 await access(new URL('../platform/dist/main.js',import.meta.url));
 const root=await mkdtemp(path.join(tmpdir(),'solace-platform-privacy-')),secret=randomBytes(48).toString('hex'),key=randomBytes(32).toString('hex'),children=[],stores=[];
 const ports={gateway:20300,auth:20301,relationships:20302,profiles:20303,referrals:20304,membership:20305,global:20306,hospitality:20307,platform:20308};
 const platformRequire=createRequire(new URL('../platform/package.json',import.meta.url)),{PrismaClient}=platformRequire('@prisma/client'),pg=new PrismaClient({datasources:{db:{url:database}}});
 t.after(async()=>{for(const s of stores)s.close();await pg.$disconnect();const exits=children.filter(c=>c.exitCode===null&&c.signalCode===null).map(c=>new Promise(r=>c.once('exit',r)));children.forEach(c=>c.kill());await Promise.all(exits);assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep+'solace-platform-privacy-'));await rm(root,{recursive:true,force:true});});
 const env={...process.env,TOKEN_SECRET:secret,MFA_ENCRYPTION_KEY:key,AUTH_EMAIL_KEY:key,PRIVACY_EXPORT_KEY:key,AUTH_EMAIL_MODE:'local',AUTH_PUBLIC_URL:'http://127.0.0.1:20300',HOST:'127.0.0.1',
  AUTH_URL:'http://127.0.0.1:20301',RELATIONSHIP_URL:'http://127.0.0.1:20302',PROFILE_URL:'http://127.0.0.1:20303',REFERRAL_URL:'http://127.0.0.1:20304',MEMBERSHIP_URL:'http://127.0.0.1:20305',GLOBAL_URL:'http://127.0.0.1:20306',HOSPITALITY_URL:'http://127.0.0.1:20307',GATEWAY_URL:'http://127.0.0.1:20300',
  PLATFORM_PRIVACY_URL:'http://127.0.0.1:20308'};
 async function start(name){
  const platform=name==='platform',childEnv=platform?{...env,DATABASE_URL:database,PRICING_HOST:'127.0.0.1',PRICING_PORT:String(ports.platform),PRICING_SESSION_URL:env.AUTH_URL+'/internal/session',PRIVACY_AUTH_URL:env.AUTH_URL,BILLING_PHASE3_ENABLED:'false',CONTACT_VERIFICATION_ENABLED:'false',REVENUECAT_ENABLED:'false'}:{...env,PORT:String(ports[name]),DB_PATH:path.join(root,name+'.sqlite')};
  const c=spawn(process.execPath,[platform?'platform/dist/main.js':`services/${name}.mjs`],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:childEnv});children.push(c);let error='';c.stderr.on('data',v=>error+=v);
  for(let i=0;i<200;i++){try{if((await fetch(`http://127.0.0.1:${ports[name]}/health`)).ok)return c;}catch{}if(c.exitCode!==null)throw Error(name+': '+error);await new Promise(r=>setTimeout(r,25));}throw Error(name+' startup failed: '+error);
 }
 for(const name of ['auth','relationships','profiles','referrals','membership','global','hospitality','gateway','platform'])await start(name);
 const authDb=new DatabaseSync(path.join(root,'auth.sqlite')),relDb=new DatabaseSync(path.join(root,'relationships.sqlite'));stores.push(authDb,relDb);
 async function call(route,token,body,method=body?'POST':'GET'){const r=await fetch('http://127.0.0.1:20300/api/'+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});const text=await r.text();let data;try{data=JSON.parse(text);}catch{data=text;}return{status:r.status,data,raw:r};}
 const password='Fictional-platform-privacy-password!';
 async function register(email,gender='woman'){const r=await call('auth/register',null,{email,password,age:30,gender});assert.equal(r.status,200,JSON.stringify(r.data));return{token:r.data.token,id:JSON.parse(Buffer.from(r.data.token.split('.')[0],'base64url')).sub};}
 const member=await register('platform-privacy-member@example.test'),admin=await register('platform-privacy-admin@example.test','man');
 // Fictional platform records for the member, written as the platform's own services would.
 const entitlementId=randomUUID();
 await pg.entitlement.create({data:{id:entitlementId,memberId:member.id,sku:'premium_monthly',environment:'SANDBOX',source:'WEB_PAYSTACK',state:'ACTIVE',autoRenews:true,periodStart:new Date(Date.now()-86400000),periodEnd:new Date(Date.now()+86400000*29)}});
 await pg.$executeRaw`INSERT INTO credit_ledger(id,member_id,environment,credit_kind,delta,reason,effect_key) VALUES(gen_random_uuid(),${member.id}::uuid,'SANDBOX','SUPER_LIKE',5,'purchase',${'qa:'+member.id})`;
 await pg.consentReceipt.create({data:{memberId:member.id,purpose:'ID_VERIFICATION',noticeVersion:'qa-platform-privacy'}});

 // Immediate export includes the platform store.
 const immediate=await call('auth/privacy/export',member.token,{password});assert.equal(immediate.status,200,JSON.stringify(immediate.data));
 assert.equal(immediate.data.services.platform.credits[0].delta,'5');assert.equal(immediate.data.services.platform.memberships[0].id,entitlementId);

 // Background export collects seven stores, including sealed platform pages.
 const worker=fixtureToken(root,secret,{sub:'export-worker',scope:'export-worker'});
 const runExport=()=>fetch(env.AUTH_URL+'/internal/exports/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+worker},body:'{}'}).then(r=>r.json());
 const requested=await call('auth/privacy/exports',member.token,{password});assert.equal(requested.status,200);assert.equal(requested.data.totalStores,7);
 for(let i=0;i<40&&authDb.prepare('SELECT status FROM privacy_export_jobs WHERE id=?').get(requested.data.id).status!=='ready';i++)await runExport();
 const ready=(await call('auth/privacy/exports',member.token)).data.items[0];assert.equal(ready.status,'ready',ready.error);assert.equal(ready.completedStores,7);
 const download=await fetch('http://127.0.0.1:20300/api/auth/privacy/exports/'+requested.data.id+'/download',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+member.token},body:JSON.stringify({password})});assert.equal(download.status,200);
 const lines=gunzipSync(Buffer.from(await download.arrayBuffer())).toString().trimEnd().split('\n').map(l=>JSON.parse(l));
 assert.deepEqual(lines[0].stores.map(s=>s.service),['auth','profiles','relationships','referrals','membership','hospitality','platform']);
 assert.ok(lines.some(l=>l.service==='platform'&&l.dataset==='consents'&&l.data.notice_version==='qa-platform-privacy'));
 await call(`auth/privacy/exports/${requested.data.id}/cancel`,member.token,{});

 // Erasure: the platform blocks while a web subscription still renews, then erases and fences.
 const setup=(await call('auth/mfa/setup',admin.token,{password})).data;admin.token=fixtureToken(root,secret,{sub:admin.id,mfa:true});relDb.prepare('INSERT INTO staff_members VALUES(?,?,?)').run(admin.id,'global_admin',new Date().toISOString());
 const eraseWorker=fixtureToken(root,secret,{sub:'erasure-worker',scope:'privacy-worker'});
 const tick=()=>fetch(env.AUTH_URL+'/internal/privacy/run',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+eraseWorker},body:'{}'}).then(r=>r.json());
 const deletion=await call('auth/privacy/deletion',member.token,{password,confirmation:'REQUEST ACCOUNT DELETION'});assert.equal(deletion.status,200);const route='auth/privacy/staff/requests/'+deletion.data.id;
 async function review(action){const view=(await call(route,admin.token)).data;authDb.prepare('UPDATE mfa_factors SET last_step=-1 WHERE account=?').run(admin.id);
  return call(route,admin.token,{action,version:view.version,password,code:hotp(setup.secret,Math.floor(Date.now()/30000)),note:'Reviewed fictional platform privacy case.',...(action==='approve'?{confirmation:'APPROVE PERMANENT ERASURE'}:{})});}
 assert.equal((await review('approve')).status,200);
 assert.equal((await tick()).status,'blocked');assert.equal((await call(route,admin.token)).data.job.last_error,'active_subscription');
 await pg.entitlement.update({where:{id:entitlementId},data:{autoRenews:false}});
 assert.equal((await review('retry')).status,200);
 const steps=[];for(let i=0;i<12;i++){const r=await tick();if(!r.processed)break;steps.push(r.step);if(r.status==='completed')break;}
 assert.deepEqual(steps,['checks','hospitality','relationships','profiles','referrals','membership','platform','auth']);
 const job=authDb.prepare('SELECT * FROM privacy_erasure_jobs WHERE request_id=?').get(deletion.data.id),receipts=JSON.parse(job.receipts);
 assert.equal(job.status,'completed');assert.equal(receipts.platform.accountHash,accountFingerprint(member.id));assert.equal(receipts.platform.service,'platform');
 assert.ok(await pg.privacyErasureFence.findUnique({where:{accountHash:accountFingerprint(member.id)}}));
 assert.equal((await pg.entitlement.findUnique({where:{id:entitlementId}})).memberId,job.id);
 assert.equal(await pg.consentReceipt.count({where:{memberId:member.id}}),0);
 assert.equal((await pg.$queryRaw`SELECT count(*)::int AS n FROM credit_ledger WHERE member_id=${member.id}::uuid`)[0].n,0);
 await assert.rejects(pg.consentReceipt.create({data:{memberId:member.id,purpose:'ID_VERIFICATION',noticeVersion:'late'}}),/erased_account_write_denied/);
 assert.equal(authDb.prepare('SELECT 1 FROM accounts WHERE id=?').get(member.id),undefined);
});

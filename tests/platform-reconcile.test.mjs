import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {compare,readLegacy} from '../scripts/reconcile-platform.mjs';

const ids=()=>Array.from({length:8},()=>randomUUID());
async function legacyStores(t,[woman,man,staff,support,security,erased]){
 const dir=await mkdtemp(path.join(tmpdir(),'solace-reconcile-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=name=>path.join(dir,name+'.sqlite'),open=name=>new DatabaseSync(file(name));
 const auth=open('auth');auth.exec('CREATE TABLE accounts(id TEXT PRIMARY KEY);CREATE TABLE identity_attestations(account TEXT PRIMARY KEY,attempt_id TEXT,provider TEXT,livemode INTEGER,adult INTEGER,document_fingerprint TEXT,verified_at TEXT,valid_until INTEGER)');
 for(const id of [woman,man,staff,support,security])auth.prepare('INSERT INTO accounts VALUES(?)').run(id);
 auth.prepare("INSERT INTO identity_attestations VALUES(?,?,?,1,1,?,?,?)").run(woman,'a','stripe','fp-w','now',Date.now()+86400000);
 auth.prepare("INSERT INTO identity_attestations VALUES(?,?,?,0,1,?,?,?)").run(man,'b','stripe','fp-m','now',Date.now()+86400000);auth.close();
 const membership=open('membership');membership.exec('CREATE TABLE memberships(account TEXT PRIMARY KEY,plan TEXT,status TEXT,expires_at TEXT)');
 membership.prepare("INSERT INTO memberships VALUES(?,'plus','active',?)").run(woman,new Date(Date.now()+86400000).toISOString());
 membership.prepare("INSERT INTO memberships VALUES(?,'gold','active',?)").run(man,new Date(Date.now()-86400000).toISOString());membership.close();
 const referrals=open('referrals');referrals.exec('CREATE TABLE credit_ledger(id TEXT PRIMARY KEY,account TEXT,invited TEXT,amount INTEGER,reason TEXT,created_at TEXT)');
 referrals.prepare("INSERT INTO credit_ledger VALUES(?,?,?,100,'referral','now')").run(randomUUID(),woman,man);referrals.close();
 const rel=open('relationships');rel.exec('CREATE TABLE staff_members(account TEXT PRIMARY KEY,role TEXT,created_at TEXT)');
 for(const [id,role] of [[staff,'global_admin'],[support,'support'],[security,'security']])rel.prepare("INSERT INTO staff_members VALUES(?,?,'now')").run(id,role);rel.close();
 return {auth:file('auth'),membership:file('membership'),referrals:file('referrals'),relationships:file('relationships')};
}

test('reconciliation flags dual billing authority, orphan privileges, unknown members and sandbox badges without writing',async t=>{
 const [woman,man,staff,support,security,erased,stranger,job]=ids(),stores=await legacyStores(t,[woman,man,staff,support,security,erased]);
 const legacy=readLegacy(stores);
 assert.deepEqual([...legacy.paid.keys()],[woman]);assert.deepEqual([...legacy.liveIdentity],[woman]);
 const report=compare(legacy,{erased:new Set([erased]),members:new Set([woman,man,stranger,erased,staff]),staged:[{id:woman,plan:'plus',status:'active'}],
  open:[{id:woman,environment:'LIVE',source:'WEB_PAYSTACK'},{id:man,environment:'LIVE',source:'APPLE'}],
  identity:[{id:woman,environment:'LIVE'},{id:man,environment:'SANDBOX'}],credits:[{id:man,total:'3'},{id:job,total:'5'}],
  staff:[{id:staff,role:'GLOBAL_ADMIN'},{id:man,role:'FINANCE_ADMIN'}]});
 assert.equal(report.writes,0);
 assert.equal(report.blocking.dualPaidAccess.count,1);assert.equal(report.blocking.platformOnlyPrivilege.count,1);
 assert.equal(report.blocking.unknownPlatformMembers.count,1);assert.equal(report.blocking.sandboxIdentityInLive.count,1);assert.equal(report.blockingCount,4);
 assert.equal(report.consistent.identityBothStores.count,1);assert.equal(report.consistent.staffMatched.count,1);
 assert.equal(report.decisions.legacyStaffWithoutPlatformRole.count,1);assert.equal(report.decisions.unmappedLegacyRoles.count,1);
 assert.equal(report.decisions.legacyReferralCredits.count,1);assert.equal(report.decisions.platformCredits.count,1);
 assert.equal(report.consistent.retainedPseudonymousCredits.count,1);assert.equal(report.consistent.stagedGrantMatches.count,1);
 assert.equal(report.decisions.legacyPaidNotStaged.count,0);assert.equal(report.blocking.erasedButActiveInLegacy.count,0);
 const drift=compare(legacy,{erased:new Set([woman]),members:new Set(),open:[],identity:[],credits:[],staff:[],staged:[{id:woman,plan:'gold',status:'active'}]});
 assert.equal(drift.blocking.erasedButActiveInLegacy.count,1);assert.equal(drift.decisions.stagedGrantDiffers.count,1);assert.equal(drift.blockingCount,1);
 assert.equal(compare(legacy,{erased:new Set(),members:new Set(),open:[],identity:[],credits:[],staff:[],staged:[]}).decisions.legacyPaidNotStaged.count,1);
 const text=JSON.stringify(report);for(const id of [woman,man,staff,support,security,stranger])assert.ok(!text.includes(id));
 assert.equal(report.blocking.dualPaidAccess.samples[0].length,16);
 const sandbox=compare(legacy,{erased:new Set(),staged:[],members:new Set(),open:[{id:woman,environment:'LIVE',source:'WEB_PAYSTACK'}],identity:[{id:man,environment:'SANDBOX'}],credits:[],staff:[]},{environment:'SANDBOX'});
 assert.equal(sandbox.blocking.dualPaidAccess.count,0);assert.equal(sandbox.blocking.sandboxIdentityInLive.count,0);
});

const database=process.env.PLATFORM_RECONCILE_TEST_DATABASE_URL;
test('reconciliation CLI reads PostgreSQL read-only and exits by conflict state',{skip:database?false:'set PLATFORM_RECONCILE_TEST_DATABASE_URL to a disposable PostgreSQL database'},async t=>{
 const [woman,man,staff,support,security,erased]=ids(),stores=await legacyStores(t,[woman,man,staff,support,security,erased]);
 const {PrismaClient}=createRequire(new URL('../platform/package.json',import.meta.url))('@prisma/client'),pg=new PrismaClient({datasources:{db:{url:database}}});t.after(()=>pg.$disconnect());
 const run=extra=>promisify(execFile)(process.execPath,['scripts/reconcile-platform.mjs',...Object.entries(stores).map(([k,v])=>`--${k}=${v}`),...extra],{env:{...process.env,PLATFORM_RECONCILE_DATABASE_URL:database}}).then(r=>({code:0,report:JSON.parse(r.stdout)}),e=>({code:e.code,report:e.stdout?JSON.parse(e.stdout):null,stderr:e.stderr}));
 const missing=await promisify(execFile)(process.execPath,['scripts/reconcile-platform.mjs']).catch(e=>e);assert.equal(missing.code,2);
 const before=await pg.entitlement.count();
 let result=await run(['--environment=SANDBOX']);assert.equal(result.report?.writes,0,result.stderr);
 const baseline=result.report.blocking.dualPaidAccess.count;
 const entitlement=await pg.entitlement.create({data:{memberId:woman,sku:'premium_monthly',environment:'SANDBOX',source:'WEB_PAYSTACK',state:'ACTIVE'}});
 t.after(()=>pg.entitlement.update({where:{id:entitlement.id},data:{state:'EXPIRED'}}));
 result=await run(['--environment=SANDBOX']);assert.equal(result.code,1);assert.equal(result.report.blocking.dualPaidAccess.count,baseline+1);
 assert.equal(await pg.entitlement.count(),before+1);
});

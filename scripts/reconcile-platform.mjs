#!/usr/bin/env node
// Read-only pre-cutover reconciliation between the existing member stores (SQLite) and the additive
// PostgreSQL platform. It never writes to either side and prints only counts and opaque fingerprints.
// Exit codes: 0 = no blocking conflicts, 1 = blocking conflicts, 2 = missing inputs.
import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const fingerprint=account=>createHash('sha256').update('solace-reconcile-v1:'+account).digest('hex').slice(0,16);
// Only unambiguous role equivalents are mapped. Every other legacy role needs an approved mapping decision.
export const roleMap={global_admin:'GLOBAL_ADMIN',support:'SUPPORT'};
const openStates=['PENDING','ACTIVE','GRACE','SUSPENDED'];

export function readLegacy({auth,membership,referrals,relationships},now=Date.now()){
 const open=file=>new DatabaseSync(file,{readOnly:true});
 const result={accounts:new Set(),paid:new Map(),liveIdentity:new Set(),referralCredits:new Map(),staff:new Map()};
 const a=open(auth);try{
  for(const r of a.prepare('SELECT id FROM accounts').iterate())result.accounts.add(r.id);
  for(const r of a.prepare('SELECT account FROM identity_attestations WHERE livemode=1 AND adult=1 AND valid_until>?').iterate(now))result.liveIdentity.add(r.account);
 }finally{a.close();}
 const m=open(membership);try{
  for(const r of m.prepare("SELECT account,plan,expires_at FROM memberships WHERE status='active' AND plan<>'free'").iterate())if(Date.parse(r.expires_at)>now)result.paid.set(r.account,r.plan);
 }finally{m.close();}
 const f=open(referrals);try{
  for(const r of f.prepare('SELECT account,sum(amount) AS total FROM credit_ledger GROUP BY account').iterate())if(r.total)result.referralCredits.set(r.account,r.total);
 }finally{f.close();}
 const s=open(relationships);try{
  for(const r of s.prepare('SELECT account,role FROM staff_members').iterate())result.staff.set(r.account,r.role);
 }finally{s.close();}
 return result;
}

export async function readPlatform(db){
 return db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
  const ids=rows=>new Set(rows.map(r=>r.id));
  // Erasure deletes these member-owned rows and pseudonymizes retained financial
  // history to an unrecorded random UUID, so only deleted-on-erasure tables can
  // identify members unknown to the legacy account authority.
  const erased=ids(await tx.$queryRaw`SELECT member_id::text AS id FROM platform_erasure_fences`);
  const members=ids(await tx.$queryRaw`SELECT member_id::text AS id FROM member_verification UNION SELECT member_id::text FROM consent_receipts
   UNION SELECT member_id::text FROM contact_challenges UNION SELECT member_id::text FROM staff_role_assignments UNION SELECT member_id::text FROM verification_checks
   UNION SELECT member_id::text FROM legacy_membership_grants UNION SELECT member_id::text FROM entitlements WHERE state::text = ANY(${openStates})`);
  const staged=await tx.$queryRaw`SELECT member_id::text AS id, plan, status, expires_at FROM legacy_membership_grants`;
  const open=await tx.$queryRaw`SELECT member_id::text AS id, environment::text AS environment, source::text AS source FROM entitlements WHERE state::text = ANY(${openStates})`;
  const identity=await tx.$queryRaw`SELECT member_id::text AS id, environment::text AS environment FROM member_verification WHERE tier='IDENTITY' AND outcome='PASSED' AND (expires_at IS NULL OR expires_at > now())`;
  const credits=await tx.$queryRaw`SELECT member_id::text AS id, sum(delta)::text AS total FROM credit_ledger GROUP BY member_id HAVING sum(delta)<>0`;
  const staff=await tx.$queryRaw`SELECT member_id::text AS id, role::text AS role FROM staff_role_assignments WHERE revoked_at IS NULL`;
  return {erased,members,open,identity,credits,staff,staged};
 },{isolationLevel:'RepeatableRead'});
}

export function compare(legacy,platform,{environment='LIVE'}={}){
 const bucket=()=>({count:0,samples:[]}),add=(b,account)=>{b.count++;if(b.samples.length<20)b.samples.push(fingerprint(account));};
 const report={blocking:{dualPaidAccess:bucket(),platformOnlyPrivilege:bucket(),unknownPlatformMembers:bucket(),sandboxIdentityInLive:bucket(),erasedButActiveInLegacy:bucket()},
  decisions:{legacyIdentityWithoutPlatformBadge:bucket(),legacyStaffWithoutPlatformRole:bucket(),unmappedLegacyRoles:bucket(),legacyReferralCredits:bucket(),platformCredits:bucket(),legacyPaidNotStaged:bucket(),stagedGrantDiffers:bucket()},
  consistent:{identityBothStores:bucket(),staffMatched:bucket(),stagedGrantMatches:bucket(),retainedPseudonymousCredits:bucket()}};
 for(const row of platform.open)if(row.environment===environment&&legacy.paid.has(row.id))add(report.blocking.dualPaidAccess,row.id);
 for(const id of platform.members)if(!legacy.accounts.has(id)&&!platform.erased.has(id))add(report.blocking.unknownPlatformMembers,id);
 for(const id of platform.erased)if(legacy.accounts.has(id))add(report.blocking.erasedButActiveInLegacy,id);
 const staged=new Map((platform.staged||[]).map(r=>[r.id,r]));
 for(const [id,plan] of legacy.paid){const g=staged.get(id);if(!g)add(report.decisions.legacyPaidNotStaged,id);else if(g.plan!==plan||g.status!=='active')add(report.decisions.stagedGrantDiffers,id);else add(report.consistent.stagedGrantMatches,id);}
 const platformRoles=new Map();for(const r of platform.staff){if(!platformRoles.has(r.id))platformRoles.set(r.id,new Set());platformRoles.get(r.id).add(r.role);}
 for(const [id,roles] of platformRoles){const legacyRole=legacy.staff.get(id);if(!legacyRole)add(report.blocking.platformOnlyPrivilege,id);else if(roleMap[legacyRole]&&roles.has(roleMap[legacyRole]))add(report.consistent.staffMatched,id);}
 for(const [id,role] of legacy.staff){if(!roleMap[role])add(report.decisions.unmappedLegacyRoles,id);else if(!platformRoles.get(id)?.has(roleMap[role]))add(report.decisions.legacyStaffWithoutPlatformRole,id);}
 const passed=new Map(platform.identity.map(r=>[r.id,r.environment]));
 for(const [id,env] of passed){if(environment==='LIVE'&&env!=='LIVE')add(report.blocking.sandboxIdentityInLive,id);else if(legacy.liveIdentity.has(id))add(report.consistent.identityBothStores,id);}
 for(const id of legacy.liveIdentity)if(!passed.has(id))add(report.decisions.legacyIdentityWithoutPlatformBadge,id);
 for(const id of legacy.referralCredits.keys())add(report.decisions.legacyReferralCredits,id);
 for(const r of platform.credits)add(legacy.accounts.has(r.id)?report.decisions.platformCredits:report.consistent.retainedPseudonymousCredits,r.id);
 const blockingCount=Object.values(report.blocking).reduce((n,b)=>n+b.count,0);
 return {format:'solace-platform-reconciliation-v1',environment,generatedAt:new Date().toISOString(),writes:0,blockingCount,...report,
  notes:['Read-only report. No membership, credit, badge or role was copied or changed.','Legacy identity attestations are never converted into platform badges automatically; decide reverification or an approved carry-over policy.','Referral credits remain non-cash; map them only under an approved redemption policy.','Staged legacy_membership_grants are compared but never treated as spendable or active entitlements.','Credits under an unknown UUID are retained pseudonymous history from completed erasures.','Sample values are one-way fingerprints, not account IDs.']};
}

async function main(){
 const args=Object.fromEntries(process.argv.slice(2).map(a=>a.match(/^--([a-z-]+)=(.*)$/)).filter(Boolean).map(m=>[m[1],m[2]]));
 const stores={auth:args.auth,membership:args.membership,referrals:args.referrals,relationships:args.relationships};
 const missing=[...Object.entries(stores).filter(([,v])=>!v||!existsSync(v)).map(([k])=>'--'+k+'=PATH'),...(process.env.PLATFORM_RECONCILE_DATABASE_URL?[]:['PLATFORM_RECONCILE_DATABASE_URL'])];
 const environment=(args.environment||'LIVE').toUpperCase();
 if(missing.length||!['LIVE','SANDBOX'].includes(environment)){console.error(JSON.stringify({missing,usage:'node scripts/reconcile-platform.mjs --auth=auth.sqlite --membership=membership.sqlite --referrals=referrals.sqlite --relationships=relationships.sqlite [--environment=LIVE|SANDBOX] (read-only database URL in PLATFORM_RECONCILE_DATABASE_URL)'}));process.exit(2);}
 const require=createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)),'../platform/package.json'));
 const {PrismaClient}=require('@prisma/client'),db=new PrismaClient({datasources:{db:{url:process.env.PLATFORM_RECONCILE_DATABASE_URL}}});
 try{const report=compare(readLegacy(stores),await readPlatform(db),{environment});console.log(JSON.stringify(report,null,1));process.exitCode=report.blockingCount?1:0;}
 finally{await db.$disconnect();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Reconciliation failed: '+e.message);process.exit(2);});

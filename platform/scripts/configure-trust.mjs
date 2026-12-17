import {readFile} from 'node:fs/promises';
import {PrismaClient} from '@prisma/client';
import {z} from 'zod';
const vendor=z.enum(['REKOGNITION','DOJAH','SMILE_ID','SUMSUB']);
const money=z.string().regex(/^\d{1,18}$/),date=z.iso.datetime({offset:true});
const schema=z.strictObject({
 environment:z.enum(['SANDBOX','LIVE']),actorId:z.uuid(),
 routes:z.array(z.strictObject({country:z.string().regex(/^[A-Z]{2}$/),provider:z.enum(['DOJAH','SMILE_ID','SUMSUB']),priority:z.number().int().positive(),enabled:z.boolean()})).max(1000).default([]),
 thresholds:z.array(z.strictObject({policyKey:z.enum(['liveness','photo_similarity','duplicate_face']),thresholdBps:z.number().int().min(5000).max(10000),enabled:z.boolean()})).default([]),
 prices:z.array(z.strictObject({provider:vendor,checkType:z.enum(['PHOTO_LIVENESS','PHOTO_MATCH','AGE_ESTIMATE','ID_DOCUMENT']),costMinor:money,currency:z.string().regex(/^[A-Z]{3}$/),effectiveFrom:date})).default([]),
 budgets:z.array(z.strictObject({provider:vendor,currency:z.string().regex(/^[A-Z]{3}$/),startsAt:date,endsAt:date,limitMinor:money})).default([]),
 triggers:z.array(z.strictObject({trigger:z.enum(['PROFILE_COMPLETE','BADGE_REQUEST','PAYOUT_REQUEST','RISK_FLAG']),tier:z.enum(['PHOTO','IDENTITY']),required:z.boolean(),enabled:z.boolean(),threshold:z.number().int().min(0).max(100).nullable()})).default([]),
 faceRetention:z.strictObject({ttlSeconds:z.number().int().min(60).max(90*86400),basis:z.string().min(10).max(120),enabled:z.boolean()}).optional(),
 reviewers:z.array(z.uuid()).default([]),
});
if(process.argv.includes('--schema')){console.log(JSON.stringify(z.toJSONSchema(schema),null,2));process.exit(0);}
const file=process.argv[2];if(!file)throw Error('Usage: node scripts/configure-trust.mjs PRIVATE_POLICY_JSON [--validate]');
const raw=await readFile(file,'utf8');if(Buffer.byteLength(raw)>131072)throw Error('Policy exceeds limit');
const policy=schema.parse(JSON.parse(raw));
for(const budget of policy.budgets)if(budget.endsAt<=budget.startsAt||BigInt(budget.limitMinor)===0n)throw Error('Invalid budget window');
if(policy.environment!==process.env.TRUST_ENVIRONMENT)throw Error('Policy and deployment environments differ');
if(process.argv.includes('--validate')){console.log('Policy schema and environment validated. No changes made.');process.exit(0);}
const db=new PrismaClient();
try{
 await db.$transaction(async tx=>{
  for(const country of new Set(policy.routes.map(r=>r.country))){
    const desired=policy.routes.filter(r=>r.country===country);
    if(new Set(desired.map(r=>r.priority)).size!==desired.length||new Set(desired.map(r=>r.provider)).size!==desired.length)throw Error('Duplicate routing priorities or providers');
    // Atomically replace a country's set so switching primary and fallback cannot conflict on priority.
    await tx.verificationRoutingRule.deleteMany({where:{country,checkType:'ID_DOCUMENT'}});
  }
  for(const route of policy.routes)await tx.verificationRoutingRule.upsert({where:{country_checkType_provider:{country:route.country,checkType:'ID_DOCUMENT',provider:route.provider}},create:{...route,checkType:'ID_DOCUMENT'},update:{priority:route.priority,enabled:route.enabled}});
  for(const threshold of policy.thresholds)await tx.verificationThreshold.upsert({where:{policyKey:threshold.policyKey},create:threshold,update:threshold});
  for(const row of policy.prices){const data={...row,costMinor:BigInt(row.costMinor),effectiveFrom:new Date(row.effectiveFrom)};await tx.verificationUnitPrice.create({data});}
  for(const row of policy.budgets){const data={...row,environment:policy.environment,limitMinor:BigInt(row.limitMinor),startsAt:new Date(row.startsAt),endsAt:new Date(row.endsAt)};await tx.verificationBudget.create({data});}
  for(const row of policy.triggers)await tx.verificationTriggerRule.upsert({where:{trigger_tier:{trigger:row.trigger,tier:row.tier}},create:row,update:row});
  if(policy.faceRetention)await tx.retentionPolicy.upsert({where:{dataClass:'FACE_COLLECTION_TEMPLATE'},create:{dataClass:'FACE_COLLECTION_TEMPLATE',...policy.faceRetention},update:policy.faceRetention});
  for(const memberId of policy.reviewers)if(!await tx.staffRoleAssignment.findFirst({where:{memberId,role:'TRUST_REVIEWER',revokedAt:null}}))await tx.staffRoleAssignment.create({data:{memberId,role:'TRUST_REVIEWER',grantedBy:policy.actorId}});
  await tx.accessAudit.create({data:{actorId:policy.actorId,action:'trust.policy.configured',targetType:'member',targetId:policy.actorId,requestId:crypto.randomUUID()}});
 });
 console.log('Approved trust policy saved and audited. Provider activation flags were not changed.');
}finally{await db.$disconnect();}

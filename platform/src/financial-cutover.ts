import {BadRequestException,ConflictException,Injectable,ServiceUnavailableException} from '@nestjs/common';
import {BillingEnvironment,Prisma} from '@prisma/client';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {Database} from './database';
import {billingEnvironment} from './billing-events.policy';
import {LegacyMigration} from './legacy-migration';

export const cutoverKey='legacy_financial_cutover';
const plans=['free','plus','gold','elite'] as const;
type Plan=typeof plans[number];
const liveMap=z.record(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),z.enum(['plus','gold','elite']));
const point=z.strictObject({sourceId:z.uuid(),recordedAt:z.iso.datetime()});
const update=z.strictObject({revision:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),held:z.boolean(),award:point,reversal:point.optional()});
const epoch='00000000-0000-4000-8000-000000000000';
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function lock(tx:Prisma.TransactionClient,key:string,shared=false){
 if(shared)await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key},0))::text`;
 else await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
}
async function active(tx:Prisma.TransactionClient){
 if(!(await tx.platformFeature.findUnique({where:{key:cutoverKey}}))?.enabled)throw new ServiceUnavailableException('Membership cutover is not active');
}
export async function blockOverlappingGrant(tx:Prisma.TransactionClient,memberId:string){
 if(!await billingAuthority(tx))return;
 if(await tx.legacyMembershipGrant.findFirst({where:{memberId,plan:{not:'free'},status:'active',expiresAt:{gt:new Date()}}}))throw new ConflictException('Your existing paid membership must end before starting a new subscription');
}
export async function billingAuthority(tx:Prisma.TransactionClient){
 await lock(tx,'financial-cutover',true);
 const enabled=(await tx.platformFeature.findUnique({where:{key:cutoverKey}}))?.enabled===true;
 if(!enabled&&process.env.CUTOVER_REQUIRE_ACTIVE==='true'&&billingEnvironment()==='LIVE')throw new ServiceUnavailableException('Live checkout is temporarily unavailable');
 return enabled;
}
@Injectable()
export class FinancialCutover {
 constructor(private db:Database){}
 async status(){
  return {active:(await this.db.platformFeature.findUnique({where:{key:cutoverKey}}))?.enabled===true};
 }
 private mapping(){
  try{return liveMap.parse(JSON.parse(process.env.CUTOVER_SUBSCRIPTION_SKUS??'{}'));}
  catch{throw new ServiceUnavailableException('Membership product mapping is unavailable');}
 }
 async membership(memberId:string){
  await active(this.db);const now=new Date(),mapping=this.mapping(),environment=billingEnvironment();
  const [grant,entitlements]=await Promise.all([
   this.db.legacyMembershipGrant.findFirst({where:{memberId,status:'active',expiresAt:{gt:now}}}),
   environment==='LIVE'?this.db.entitlement.findMany({where:{memberId,environment,OR:[{state:'ACTIVE',periodEnd:{gt:now}},{state:'GRACE',graceUntil:{gt:now}}]},select:{sku:true,periodEnd:true,graceUntil:true,state:true}}):[],
  ]);
  const candidates=entitlements.map(row=>{
   const plan=mapping[row.sku];
   if(!plan)throw new ServiceUnavailableException('Membership product is not mapped');
   return {plan,paidThrough:(row.state==='GRACE'?row.graceUntil:row.periodEnd)!.toISOString(),legacy:false};
  }) as {plan:Plan,paidThrough:string,legacy:boolean}[];
  if(grant&&grant.plan!=='free')candidates.push({plan:grant.plan as Plan,paidThrough:grant.expiresAt.toISOString(),legacy:true});
  return candidates.sort((a,b)=>plans.indexOf(b.plan)-plans.indexOf(a.plan)||b.paidThrough.localeCompare(a.paidThrough))[0]??{plan:'free',paidThrough:null,legacy:false};
 }
 async points(memberId:string,before?:string,limit=20){
  return this.db.$transaction(async tx=>{
   await active(tx);
   const owner={memberId};
   const anchor=before?await tx.legacyReferralCredit.findFirst({where:{...owner,sourceId:before}}):null;
   if(before&&!anchor)throw new BadRequestException('Unknown credit history cursor');
   const totals=await tx.$queryRaw<{balance:bigint,available:bigint}[]>`
    SELECT coalesce(sum(c.amount),0)::bigint AS balance,
      coalesce(sum(c.amount) FILTER (WHERE NOT coalesce(s.held,c.held)),0)::bigint AS available
    FROM legacy_referral_credits c LEFT JOIN referral_point_states s ON s.award_id=coalesce(c.reversal_of,c.source_id)
    WHERE c.member_id=${memberId}::uuid`;
   const rows=await tx.legacyReferralCredit.findMany({where:{...owner,...(anchor?{OR:[
    {recordedAt:{lt:anchor.recordedAt}},{recordedAt:anchor.recordedAt,sourceId:{lt:anchor.sourceId}},
   ]}:{})},orderBy:[{recordedAt:'desc'},{sourceId:'desc'}],take:limit+1});
   const balance=Number(totals[0].balance),availableBalance=Number(totals[0].available);
   if(!Number.isSafeInteger(balance)||!Number.isSafeInteger(availableBalance))throw new ServiceUnavailableException('Credit totals require review');
   return {balance,availableBalance,items:rows.slice(0,limit).map(c=>({id:c.sourceId,amount:c.amount,reason:c.reason,created_at:c.recordedAt.toISOString()})),nextCursor:rows.length>limit?rows[limit-1].sourceId:null};
  },{isolationLevel:'RepeatableRead'});
 }
 async updatePoints(memberId:string,input:unknown){
  const parsed=update.safeParse(input);
  if(!parsed.success)throw new BadRequestException('Invalid referral credit movement');
  const {award,reversal,revision,held}=parsed.data;
  if(reversal&&(reversal.sourceId===award.sourceId||reversal.recordedAt<award.recordedAt))throw new BadRequestException('Invalid referral reversal');
  return this.db.$transaction(async tx=>{
   await lock(tx,'financial-cutover',true);
   await active(tx);
   await lock(tx,'platform-privacy:'+memberId);
   if(await tx.privacyErasureFence.findUnique({where:{memberId}}))return {erased:true};
   const state=await tx.referralPointState.findUnique({where:{awardId:award.sourceId}});
   if(state&&state.memberId!==memberId)throw new ConflictException('Credit owner mismatch');
   for(const movement of [{...award,amount:100,reversalOf:null},...(reversal?[{...reversal,amount:-100,reversalOf:award.sourceId}]:[])]){
    const {sourceId,amount,reversalOf}=movement,recordedAt=new Date(movement.recordedAt);
    const present=await tx.legacyReferralCredit.findUnique({where:{sourceId}});
    if(present){
     if(present.memberId!==memberId||present.amount!==amount||present.reversalOf!==reversalOf||+present.recordedAt!==+recordedAt)throw new ConflictException('Credit movement changed');
    }else{
     await tx.legacyReferralCredit.create({data:{sourceId,memberId,amount,reversalOf,recordedAt,batchId:epoch,held,sourceHash:hash(movement),reason:amount>0?'referral-profile-80':'referral-reversed'}});
    }
   }
   if(state?.revision===BigInt(revision)&&state.held!==held)throw new ConflictException('Credit review revision changed');
   if(!state||state.revision<BigInt(revision))await tx.referralPointState.upsert({where:{awardId:award.sourceId},create:{awardId:award.sourceId,memberId,revision,held},update:{revision,held}});
   return {saved:true};
  });
 }
 async switch(input:unknown,enabled:boolean,apply:boolean){
  const data=new LegacyMigration(this.db).normalize(input);
  return this.db.$transaction(async tx=>{
   await lock(tx,'financial-cutover');
   await lock(tx,'legacy-import');
   const flag=await tx.platformFeature.findUnique({where:{key:cutoverKey}});
   if(enabled){
    const receipt=await tx.legacyMigrationReceipt.findUnique({where:{batchId:data.batchId}});
    if(receipt?.manifestHash!==hash(data))throw new ConflictException('The frozen source does not match its import receipt');
    if(await tx.legacyMembershipGrant.count()!==data.memberships.length||await tx.legacyReferralCredit.count()!==data.credits.length)throw new ConflictException('Staged inventory does not match frozen source');
    for(const row of data.memberships)if((await tx.legacyMembershipGrant.findUnique({where:{memberId:row.memberId}}))?.sourceHash!==hash(row))throw new ConflictException('Staged membership changed');
    for(const row of data.credits)if((await tx.legacyReferralCredit.findUnique({where:{sourceId:row.sourceId}}))?.sourceHash!==hash(row))throw new ConflictException('Staged credit changed');
    const mapping=this.mapping();
    const skus=await tx.product.findMany({where:{kind:'SUBSCRIPTION',prices:{some:{OR:[{effectiveTo:null},{effectiveTo:{gt:new Date()}}]}}},select:{sku:true}});
    if(skus.some(x=>!mapping[x.sku]))throw new ConflictException('Map every available subscription product to its exact member tier');
   }
   if(await this.pendingLiveBilling(tx))throw new ConflictException('Reconcile PostgreSQL live billing before changing authority');
   if(apply)await tx.platformFeature.upsert({where:{key:cutoverKey},create:{key:cutoverKey,enabled},update:{enabled}});
   return {batchId:data.batchId,wasActive:flag?.enabled??false,requestedActive:enabled,applied:apply,memberships:data.memberships.length,movements:data.credits.length};
  },{timeout:60000});
 }
 private async pendingLiveBilling(tx:Prisma.TransactionClient){
  const environment:BillingEnvironment='LIVE';
  return await tx.paymentOrder.count({where:{environment,status:{in:['CREATED','PROCESSING']}}})||
   await tx.entitlement.count({where:{environment,OR:[{autoRenews:true},{state:{in:['PENDING','GRACE','SUSPENDED']}},{state:'ACTIVE',periodEnd:{gt:new Date()}}]}})||
   await tx.creditLedger.count({where:{environment}});
 }
}

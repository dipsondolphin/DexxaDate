import {BadRequestException,ConflictException,Injectable} from '@nestjs/common';
import {Prisma} from '@prisma/client';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {Database} from './database';
const membership=z.strictObject({memberId:z.uuid(),plan:z.enum(['free','plus','gold','elite']),status:z.enum(['active','inactive','expired']),expiresAt:z.iso.datetime()});
const credit=z.strictObject({sourceId:z.uuid(),memberId:z.uuid(),amount:z.union([z.literal(100),z.literal(-100)]),reason:z.enum(['referral-profile-80','referral-reversed']),recordedAt:z.iso.datetime(),reversalOf:z.uuid().nullable(),held:z.boolean()});
const manifest=z.strictObject({version:z.literal(1),batchId:z.uuid(),memberships:z.array(membership).max(1000),credits:z.array(credit).max(5000)});
const digest=(row:unknown)=>createHash('sha256').update(JSON.stringify(row)).digest('hex');
@Injectable()
export class LegacyMigration {
 constructor(private db:Database){}
 private async serial<T>(fn:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>{
  for(let attempt=0;;attempt++)try{return await this.db.$transaction(fn,{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:60000});}
  catch(error){if(attempt>=2||!(error instanceof Prisma.PrismaClientKnownRequestError)||error.code!=='P2034')throw error;}
 }
 normalize(input:unknown){
  const parsed=manifest.safeParse(input);if(!parsed.success)throw new BadRequestException('Invalid legacy migration manifest');
  const data=parsed.data;data.memberships.sort((a,b)=>a.memberId.localeCompare(b.memberId));data.credits.sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
  if(new Set(data.memberships.map(x=>x.memberId)).size!==data.memberships.length||new Set(data.credits.map(x=>x.sourceId)).size!==data.credits.length)throw new BadRequestException('Duplicate source rows');
  for(const row of data.credits){
   if(row.amount===100&&(row.reason!=='referral-profile-80'||row.reversalOf!==null))throw new BadRequestException('Invalid referral award');
   if(row.amount===-100){const award=data.credits.find(x=>x.sourceId===row.reversalOf);if(row.reason!=='referral-reversed'||!award||award.amount!==100||award.memberId!==row.memberId)throw new BadRequestException('Reversal requires its original award in the same manifest');}
  }
  if(new Set(data.credits.filter(x=>x.reversalOf).map(x=>x.reversalOf)).size!==data.credits.filter(x=>x.reversalOf).length)throw new BadRequestException('Duplicate referral reversal');
  return data;
 }
 async run(input:unknown,apply=false){
  const data=this.normalize(input),manifestHash=digest(data),points=data.credits.reduce((n,x)=>n+BigInt(x.amount),0n);
  return this.serial(async tx=>{
   await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('financial-cutover',0))::text`;
   await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('legacy-import',0))::text`;
   const prior=await tx.legacyMigrationReceipt.findUnique({where:{batchId:data.batchId}});
   if(prior){if(prior.manifestHash!==manifestHash)throw new ConflictException('Batch ID has different source content');return {...prior,points:String(prior.points),replayed:true,authorityChanged:false};}
   if(apply&&(await tx.platformFeature.findUnique({where:{key:'legacy_financial_cutover'}}))?.enabled)throw new ConflictException('Bulk legacy import is closed after the authority switch');
   const owners=[...new Set([...data.memberships,...data.credits].map(x=>x.memberId))].sort();
   for(const member of owners){await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'platform-privacy:'+member},0))::text`;if(await tx.privacyErasureFence.findUnique({where:{memberId:member}}))throw new ConflictException('An account in this manifest was erased');}
   let addedMemberships=0,addedCredits=0;
   for(const row of data.memberships){const sourceHash=digest(row),existing=await tx.legacyMembershipGrant.findUnique({where:{memberId:row.memberId}});
    if(existing&&existing.sourceHash!==sourceHash)throw new ConflictException('Membership changed; reconcile before replacing an import');
    if(!existing){addedMemberships++;if(apply)await tx.legacyMembershipGrant.create({data:{...row,expiresAt:new Date(row.expiresAt),batchId:data.batchId,sourceHash}});}
   }
   for(const row of data.credits){const sourceHash=digest(row),existing=await tx.legacyReferralCredit.findUnique({where:{sourceId:row.sourceId}});
    if(existing&&existing.sourceHash!==sourceHash)throw new ConflictException('Credit source ID has different content');
    if(!existing){addedCredits++;if(apply){await tx.legacyReferralCredit.create({data:{...row,recordedAt:new Date(row.recordedAt),batchId:data.batchId,sourceHash}});}}
   }
   if(apply)await tx.legacyMigrationReceipt.create({data:{batchId:data.batchId,manifestHash,memberships:data.memberships.length,movements:data.credits.length,points}});
   return {batchId:data.batchId,manifestHash,memberships:data.memberships.length,movements:data.credits.length,points:String(points),addedMemberships,addedCredits,applied:apply,replayed:false,authorityChanged:false,creditType:'NON_CASH_REFERRAL_POINTS'};
  });
 }
}

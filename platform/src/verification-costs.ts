import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { VerificationVendor, VerificationCheckType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Database } from './database';
import { trustEnvironment } from './trust-policy';
@Injectable()
export class VerificationCosts {
  constructor(private db:Database){}
  async reserve(checkId:string,provider:VerificationVendor,checkType:VerificationCheckType,quantity=1){
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>100)throw Error('Invalid verification quantity');
    const environment=trustEnvironment();
    return this.db.$transaction(async tx=>{
      const rate=await tx.verificationUnitPrice.findFirst({where:{provider,checkType,effectiveFrom:{lte:new Date()}},orderBy:{effectiveFrom:'desc'}});
      if(!rate)throw new ServiceUnavailableException('Verification pricing is awaiting approval');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'verification-budget:'+provider+':'+rate.currency},0))::text`;
      const budget=await tx.verificationBudget.findFirst({where:{environment,provider,currency:rate.currency,startsAt:{lte:new Date()},endsAt:{gt:new Date()}},orderBy:{startsAt:'desc'}});
      if(!budget)throw new ServiceUnavailableException('Verification budget is awaiting approval');
      const spent=await tx.verificationCost.aggregate({where:{environment,provider,currency:rate.currency,incurredAt:{gte:budget.startsAt,lt:budget.endsAt}},_sum:{costMinor:true}});
      const cost=rate.costMinor*BigInt(quantity);
      if((spent._sum.costMinor??0n)+cost>budget.limitMinor)throw new ServiceUnavailableException('Verification is temporarily unavailable');
      await tx.verificationCost.create({data:{environment,checkId,provider,checkType,costMinor:cost,currency:rate.currency,
        estimated:true,billingLineKey:'reserve:'+randomUUID(),incurredAt:new Date()}});
    });
  }
}

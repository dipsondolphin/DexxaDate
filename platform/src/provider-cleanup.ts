import {ConflictException,Injectable,Optional} from '@nestjs/common';
import {VerificationCheck} from '@prisma/client';
import {createHash} from 'node:crypto';
import {Database} from './database';
import {ProviderRouter} from './provider-router';
import {billingEnvironment} from './billing-events.policy';
import {open} from './billing-crypto';

export const cleanupBinding=(check:Pick<VerificationCheck,'id'|'provider'|'environment'|'providerReference'>)=>
 createHash('sha256').update(JSON.stringify([check.id,check.provider,check.environment,check.providerReference])).digest('hex');

@Injectable()
export class ProviderCleanup {
 constructor(private db:Database,@Optional() private router?:ProviderRouter){}
 async recordIdentity(checkId:string,provider:string,environment:string,source:'operator_review'|'provider_webhook',evidence:string,reference?:string){
  if(!/^[a-f0-9]{64}$/.test(evidence))throw new ConflictException('A verified provider evidence digest is required');
  return this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM verification_checks WHERE id=${checkId}::uuid FOR UPDATE`;
   const check=await tx.verificationCheck.findUnique({where:{id:checkId}});
   if(!check||check.checkType!=='ID_DOCUMENT'||check.provider!==provider||check.environment!==environment||
    source==='provider_webhook'&&(!reference||check.providerReference!==reference))throw new ConflictException('Provider cleanup does not match this verification');
   if(check.processingUntil&&check.processingUntil>new Date())throw new ConflictException('Verification is still being submitted');
   const binding=cleanupBinding(check);
   const existing=await tx.identityCleanupReceipt.findUnique({where:{checkId}});
   if(existing?.binding===binding)return {confirmed:true,replayed:true};
   await tx.identityCleanupReceipt.upsert({where:{checkId},create:{checkId,binding,source,evidenceHash:evidence},update:{binding,source,evidenceHash:evidence,confirmedAt:new Date()}});
   await tx.verificationCheck.update({where:{id:checkId},data:{outcome:'REVOKED',decidedAt:new Date()}});
   await tx.memberVerification.updateMany({where:{memberId:check.memberId,environment:check.environment,tier:{in:['IDENTITY','AGE']},outcome:'PASSED'},data:{outcome:'REVOKED',version:{increment:1}}});
   return {confirmed:true,replayed:false};
  });
 }
 async billing(memberId:string){
  const [subscriptions,authorizations]=await Promise.all([
   this.db.$queryRaw<{id:string}[]>`
    SELECT e.id FROM entitlements e WHERE e.member_id=${memberId}::uuid AND
      (e.auto_renews OR (e.subscription_reference IS NOT NULL AND e.source IN ('WEB_PAYSTACK','STRIPE','PADDLE') AND NOT EXISTS (
       SELECT 1 FROM audit_log a WHERE a.target_type='subscription_cleanup' AND a.target_id=e.id AND a.service='provider-cleanup'
        AND a.action=encode(sha256(convert_to(concat_ws('|',e.environment::text,e.source::text,e.subscription_reference,e.customer_code),'UTF8')),'hex')
      ))) ORDER BY e.id LIMIT 1`,
   this.db.billingAuthorization.findMany({where:{memberId,revokedAt:null},select:{id:true},take:2}),
  ]);
  if(!subscriptions.length&&!authorizations.length)return false;
  if(!this.router)throw new ConflictException('financial_reconciliation_required');
  // One external obligation per lease attempt bounds the time spent in the
  // privacy worker. A replay re-reads provider state before any mutation.
  if(subscriptions.length)await this.stopSubscription(memberId,subscriptions[0].id);
  else await this.stopAuthorization(memberId,authorizations[0].id);
  return true;
 }
 private async stopSubscription(memberId:string,id:string){
  await this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM entitlements WHERE id=${id}::uuid FOR UPDATE`;
   const row=await tx.entitlement.findFirst({where:{id,memberId}});
   if(!row)return;
   if(row.environment!==billingEnvironment()||!row.subscriptionReference||!row.customerCode||
    !['WEB_PAYSTACK','STRIPE','PADDLE'].includes(row.source)||
    await tx.dunningAttempt.count({where:{entitlementId:id,state:{in:['RUNNING','RETRY']}}}))throw new ConflictException('financial_reconciliation_required');
   const provider=this.router!.get(row.source),code=row.subscriptionReference,owner=row.customerCode;
   const proof=createHash('sha256').update([row.environment,row.source,code,owner].join('|')).digest('hex');
   if(!row.autoRenews&&await tx.accessAudit.findFirst({where:{targetType:'subscription_cleanup',targetId:id,service:'provider-cleanup',action:proof}}))return;
   const stopped=async()=>{
    if(provider.renewalStopped)return provider.renewalStopped(code,owner);
    if(provider.managedSubscription){
     const sub=await provider.managedSubscription(code);
     if(sub.id!==code||sub.customerCode!==owner||sub.environment!==row.environment)throw new ConflictException('financial_reconciliation_required');
     return sub.autoRenews===false;
    }
    const sub=await provider.fetchSubscription(code);
    if(sub.code!==code||sub.customerCode!==owner)throw new ConflictException('financial_reconciliation_required');
    return ['non-renewing','cancelled','completed','complete'].includes(sub.status);
   };
   if(!await stopped()){
    await provider.cancelSubscription({code});
    if(!await stopped())throw new ConflictException('financial_reconciliation_required');
   }
   await tx.entitlement.update({where:{id},data:{autoRenews:false}});
   await tx.dunningAttempt.updateMany({where:{entitlementId:id,state:'PENDING'},data:{state:'DONE'}});
   await tx.accessAudit.create({data:{targetType:'subscription_cleanup',targetId:id,service:'provider-cleanup',action:proof,requestId:id}});
  },{timeout:35000});
 }
 private async stopAuthorization(memberId:string,id:string){
  await this.db.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM billing_authorizations WHERE id=${id}::uuid FOR UPDATE`;
   const row=await tx.billingAuthorization.findFirst({where:{id,memberId,revokedAt:null}});
   if(!row)return;
   if(row.environment!==billingEnvironment()||row.source!=='WEB_PAYSTACK'||
    await tx.entitlement.count({where:{memberId,authorizationId:id,autoRenews:true}})||
    await tx.dunningAttempt.count({where:{entitlement:{authorizationId:id},state:{in:['RUNNING','RETRY']}}}))throw new ConflictException('financial_reconciliation_required');
   const provider=this.router!.get(row.source);
   if(!provider.deactivateAuthorization)throw new ConflictException('financial_reconciliation_required');
   await provider.deactivateAuthorization(open(row.encryptedToken));
   await tx.billingAuthorization.update({where:{id},data:{revokedAt:new Date(),encryptedToken:Buffer.alloc(0)}});
  },{timeout:35000});
 }
}

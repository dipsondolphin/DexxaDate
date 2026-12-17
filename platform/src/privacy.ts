import {BadRequestException,ConflictException,Injectable,OnModuleDestroy,OnModuleInit} from '@nestjs/common';
import {createCipheriv,createHash,randomBytes,randomUUID} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {Prisma} from '@prisma/client';
import {Database} from './database';
import {privacyQueries} from './privacy-projections';
import {open as openBilling} from './billing-crypto';
import {cleanupBinding} from './provider-cleanup';

const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const encode=(value:unknown)=>JSON.stringify(value,(_,v)=>typeof v==='bigint'?v.toString():v);
const limit=16*1024*1024;
@Injectable()
export class PlatformPrivacy implements OnModuleInit,OnModuleDestroy {
 private timer?:NodeJS.Timeout;
 constructor(private db:Database){}
 onModuleInit(){this.timer=setInterval(()=>void this.expire().catch(()=>{}),60000);this.timer.unref();}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async expire(){await this.db.privacySnapshot.deleteMany({where:{expiresAt:{lte:new Date()}}});}
 private async lock(tx:Prisma.TransactionClient,member:string){await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'platform-privacy:'+member},0))::text`;}
 private async rows(tx:Prisma.TransactionClient,member:string,emit:(row:any)=>void){
  if(await tx.privacyErasureFence.findUnique({where:{memberId:member}}))throw new ConflictException('Account data was erased');
  for(const [table,sql]of Object.entries(privacyQueries))for(let offset=0;;offset+=250){
   const rows=await tx.$queryRawUnsafe<any[]>(sql+' ORDER BY 1 LIMIT 250 OFFSET $2',member,offset);
   for(const data of rows){if(table==='orders'){const cipher=data.email_cipher;delete data.email_cipher;if(cipher)data.billingEmail=openBilling(cipher);}emit({table,...data});}if(rows.length<250)break;
  }
 }
 async export(member:string){
  return this.db.$transaction(async tx=>{
   const records:any[]=[];let bytes=0;await this.rows(tx,member,row=>{bytes+=Buffer.byteLength(encode(row));if(bytes>8*1024*1024)throw new ConflictException('Use a background export for this account');records.push(row);});
   return {service:'platform',account:member,complete:true,datasets:{accountData:records}};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:30000});
 }
 async snapshot(member:string,job:string,key:string,page:number,expires:number){
  if(!/^[a-f0-9]{64}$/.test(key)||!Number.isSafeInteger(page)||page<0||!Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+86400000)throw new BadRequestException('Invalid snapshot request');
  await this.expire();
  return this.db.$transaction(async tx=>{
   await this.lock(tx,member);
   let saved=await tx.privacySnapshot.findUnique({where:{jobId:job}});
   if(saved&&(saved.memberId!==member||saved.keyHash!==hash(key)||saved.expiresAt.getTime()!==expires))throw new ConflictException('Snapshot binding changed');
   if(!saved){
    const summary={service:'platform',account:member,job,snapshotAt:new Date().toISOString(),expiresAt:expires,datasets:{accountData:0},pages:0,bytes:0,records:0};
    const pages:any[]=[];let lines:string[]=[],size=0;
    const flush=()=>{if(!lines.length)return;const raw=Buffer.from(lines.join('')),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
     cipher.setAAD(Buffer.from(`solace-export-v2|${job}|platform|${pages.length}`));const packed=gzipSync(raw),encrypted=Buffer.concat([iv,cipher.update(packed),cipher.final(),cipher.getAuthTag()]);
     pages.push({index:pages.length,hash:hash(raw),bytes:raw.length,records:lines.length,payload:encrypted.toString('base64')});lines=[];size=0;};
    await this.rows(tx,member,data=>{const line=encode({type:'record',service:'platform',dataset:'accountData',data})+'\n',n=Buffer.byteLength(line);
     if(n>128*1024||summary.bytes+n>limit)throw new ConflictException('Managed export required: account exceeds export limits');
     if(size+n>65536||lines.length>=100)flush();lines.push(line);size+=n;summary.bytes+=n;summary.records++;summary.datasets.accountData++;});
    flush();summary.pages=pages.length;
    const used=await tx.$queryRaw<{bytes:bigint}[]>`SELECT coalesce(sum(octet_length(pages::text)),0)::bigint AS bytes FROM platform_privacy_snapshots`;
    if(Number(used[0].bytes)+Buffer.byteLength(encode(pages))>64*1024*1024)throw new ConflictException('Export temporary storage is full');
    saved=await tx.privacySnapshot.create({data:{jobId:job,memberId:member,keyHash:hash(key),expiresAt:new Date(expires),summary,pages}});
   }
   const pages=saved.pages as any[];if(page>pages.length)throw new BadRequestException('Invalid snapshot page');
   return {summary:saved.summary,page:pages[page]??null};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:30000});
 }
 async ready(member:string,tx:Prisma.TransactionClient=this.db,allowBillingCleanup=false){
  const unresolved=await tx.trustReviewCase.count({where:{OR:[{memberId:member},{reporterId:member}],status:{not:'CLOSED'}}});
  if(unresolved)return {service:'platform',ready:false,reason:'unresolved_safety_cases'};
  const checks=await tx.verificationCheck.findMany({where:{memberId:member},select:{id:true,checkType:true,environment:true,provider:true,providerReference:true,outcome:true,processingUntil:true,processingToken:true}});
  if(checks.some(c=>c.outcome==='IN_PROGRESS'||c.processingUntil&&c.processingUntil>new Date()))return {service:'platform',ready:false,reason:'platform_cleanup_pending'};
  // Identity vendors retain documents externally. Do not claim deletion without a
  // vendor cleanup contract and independently reviewed receipt.
  const external=checks.filter(c=>c.checkType==='ID_DOCUMENT'&&(c.providerReference||c.processingToken||['NEEDS_REVIEW','REVOKED'].includes(c.outcome)));
  const confirmations=await tx.identityCleanupReceipt.findMany({where:{checkId:{in:external.map(c=>c.id)}}});
  if(external.some(c=>!confirmations.some(r=>r.checkId===c.id&&r.binding===cleanupBinding(c))))return {service:'platform',ready:false,reason:'provider_cleanup_required'};
  const ids=checks.map(c=>c.id);
  const resources=await tx.verificationResource.count({where:{checkId:{in:ids},deletedAt:null}});
  if(resources){await tx.verificationResource.updateMany({where:{checkId:{in:ids},deletedAt:null},data:{purgeAfter:new Date()}});return {service:'platform',ready:false,reason:'platform_cleanup_pending'};}
  const [recurring,tokens,virtual,attempts,dunning,openOrders]=await Promise.all([
   tx.entitlement.count({where:{memberId:member,autoRenews:true}}),tx.billingAuthorization.count({where:{memberId:member,revokedAt:null}}),
   tx.virtualAccount.count({where:{memberId:member,disabledAt:null}}),tx.paymentAttempt.count({where:{order:{memberId:member},state:{in:['STARTED','READY','UNKNOWN']}}}),
   tx.dunningAttempt.count({where:{entitlement:{memberId:member},state:{in:['RUNNING','RETRY']}}}),
   tx.paymentOrder.count({where:{memberId:member,status:{in:['CREATED','PROCESSING']}}}),
  ]);
  const blocked=Boolean(virtual||attempts||dunning||openOrders||!allowBillingCleanup&&(recurring||tokens));
  return {service:'platform',ready:!blocked,...(blocked?{reason:'financial_reconciliation_required'}:{})};
 }
 async erase(member:string,job:string){
  return this.db.$transaction(async tx=>{
   await this.lock(tx,member);const prior=await tx.privacyErasureFence.findUnique({where:{memberId:member}});
   if(prior){if(prior.jobId!==job)throw new ConflictException('Different erasure receipt');return this.receipt(member,job,prior.erasedAt,true);}
   const ready=await this.ready(member,tx);if(!ready.ready)throw new ConflictException(ready.reason);
   const anon=randomUUID();await tx.$queryRaw`SELECT set_config('solace.erasure_member',${member},true),set_config('solace.erasure_pseudonym',${anon},true)`;
   const ids=(await tx.verificationCheck.findMany({where:{memberId:member},select:{id:true}})).map(c=>c.id);
   await tx.verificationResource.deleteMany({where:{checkId:{in:ids}}});await tx.trustProviderWebhook.deleteMany({where:{checkId:{in:ids}}});
   await tx.trustReviewCase.deleteMany({where:{memberId:member}});await tx.trustReviewCase.updateMany({where:{reporterId:member},data:{reporterId:anon}});
   await tx.trustReviewCase.updateMany({where:{assignedTo:member},data:{assignedTo:anon}});
   await tx.visibilityRestriction.deleteMany({where:{memberId:member}});await tx.visibilityRestriction.updateMany({where:{createdBy:member},data:{createdBy:anon}});
   await tx.verificationCheck.deleteMany({where:{memberId:member}});
   await tx.verificationErasureReceipt.deleteMany({where:{erasure:{memberId:member}}});await tx.verificationErasure.deleteMany({where:{memberId:member}});
   await tx.verificationErasure.updateMany({where:{reviewedBy:member},data:{reviewedBy:anon}});
   for(const model of ['memberVerification','contactChallenge','consentReceipt','trustRiskSignal','memberPhoneProof','identityDocumentProof','privacySnapshot','legacyMembershipGrant','storeCustomer','billingPushDevice'] as const)await (tx[model] as any).deleteMany({where:{memberId:member}});
   await tx.memberBlock.deleteMany({where:{OR:[{blockerId:member},{blockedId:member}]}});
   await tx.staffRoleAssignment.deleteMany({where:{memberId:member}});await tx.staffRoleAssignment.updateMany({where:{grantedBy:member},data:{grantedBy:anon}});
   await tx.referralPointState.deleteMany({where:{memberId:member}});
   await tx.billingReminder.deleteMany({where:{memberId:member}});
   await tx.billingAuthorization.updateMany({where:{memberId:member},data:{memberId:anon,encryptedToken:Buffer.alloc(0),revokedAt:new Date()}});
   await tx.virtualAccount.updateMany({where:{memberId:member},data:{memberId:anon,encryptedDetail:Buffer.alloc(0),disabledAt:new Date()}});
   await tx.entitlement.updateMany({where:{memberId:member},data:{memberId:anon,state:'REVOKED',autoRenews:false,customerCode:null,subscriptionReference:null}});
   await tx.paymentAttempt.updateMany({where:{order:{memberId:member}},data:{checkoutCipher:null}});
   await tx.paymentOrder.updateMany({where:{memberId:member},data:{memberId:anon,emailCipher:null}});
   await tx.storePurchase.updateMany({where:{memberId:member},data:{memberId:anon}});
   await tx.$executeRaw`UPDATE credit_ledger SET member_id=${anon}::uuid WHERE member_id=${member}::uuid`;
   await tx.$executeRaw`UPDATE legacy_referral_credits SET member_id=${anon}::uuid WHERE member_id=${member}::uuid`;
   await tx.$executeRaw`UPDATE audit_log SET actor_id=CASE WHEN actor_id=${member}::uuid THEN ${anon}::uuid ELSE actor_id END,target_id=CASE WHEN target_id=${member}::uuid THEN ${anon}::uuid ELSE target_id END WHERE actor_id=${member}::uuid OR target_id=${member}::uuid`;
   const fence=await tx.privacyErasureFence.create({data:{memberId:member,jobId:job}});return this.receipt(member,job,fence.erasedAt,false);
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:30000});
 }
 private receipt(member:string,job:string,at:Date,replayed:boolean){return {service:'platform',job,accountHash:hash('solace-account-erasure-v1:'+member),erased:true,erasedAt:at.toISOString(),replayed};}
 async recoveryCheck(member:string,job:string){
  const fence=await this.db.privacyErasureFence.findUnique({where:{memberId:member}});
  if(fence?.jobId!==job)return false;
  const columns=await this.db.$queryRaw<{table_name:string,column_name:string}[]>`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND column_name IN ('member_id','actor_id','reporter_id','blocker_id','blocked_id','granted_by','created_by','assigned_to','reviewed_by','target_id') AND table_name<>'platform_erasure_fences'`;
  for(const {table_name:t,column_name:c}of columns){if(!/^[a-z_]+$/.test(t)||!/^[a-z_]+$/.test(c))throw Error('Unexpected privacy schema');
   const rows=await this.db.$queryRawUnsafe<any[]>(`SELECT 1 FROM "${t}" WHERE "${c}"=$1::uuid LIMIT 1`,member);if(rows.length)return false;}
  return true;
 }
}

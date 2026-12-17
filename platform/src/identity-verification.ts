import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { Database } from './database';
import { VerificationCosts } from './verification-costs';
import { PhotoVerification } from './photo-verification';
import { DojahIdentity, SmileIdentity, SumsubIdentity } from './identity-adapters';
import { IdVerificationProvider, IdentityInput, IdentityProviderError, IdentityResult, documentDigest, sumsubEvent } from './identity-provider';
import {ProviderCleanup} from './provider-cleanup';
import {z} from 'zod';
import { trustEnvironment } from './trust-policy';

@Injectable()
export class VerificationRouter {
  private vendors=new Map<string,IdVerificationProvider>();
  constructor(private db:Database){
    if(process.env.DOJAH_ENABLED==='true')this.vendors.set('DOJAH',new DojahIdentity());
    if(process.env.SMILE_ENABLED==='true')this.vendors.set('SMILE_ID',new SmileIdentity());
    if(process.env.SUMSUB_ENABLED==='true')this.vendors.set('SUMSUB',new SumsubIdentity());
  }
  provider(vendor:string){const adapter=this.vendors.get(vendor);if(!adapter)throw new ServiceUnavailableException('Identity checks are not available yet');return adapter;}
  async candidates(country:string){
    const rules=await this.db.verificationRoutingRule.findMany({where:{country,checkType:'ID_DOCUMENT',enabled:true},orderBy:{priority:'asc'}});
    return rules.flatMap(rule=>this.vendors.has(rule.provider)?[this.vendors.get(rule.provider)!]:[]);
  }
}
@Injectable()
export class IdentityVerification {
  constructor(private db:Database,private router:VerificationRouter,private costs:VerificationCosts,private photos:PhotoVerification,@Optional() private cleanup?:ProviderCleanup){}
  async start(memberId:string,requestKey:string,country:string,documentType:string,documentNumber:string|undefined,token:string){
    const environment=trustEnvironment();
    const consent=await this.db.consentReceipt.findFirst({where:{memberId,purpose:'ID_VERIFICATION',withdrawnAt:null,noticeVersion:process.env.TRUST_NOTICE_VERSION}});
    if(!consent)throw new ForbiddenException('Please review and accept the identity privacy notice');
    const photo=await this.db.memberVerification.findUnique({where:{memberId_tier:{memberId,tier:'PHOTO'}}});
    if(photo?.environment!==environment||photo.outcome!=='PASSED')throw new ConflictException('Complete photo verification first');
    const rule=await this.db.verificationTriggerRule.findUnique({where:{trigger_tier:{trigger:'BADGE_REQUEST',tier:'IDENTITY'}}});
    if(!rule?.enabled)throw new ServiceUnavailableException('Identity verification is not open yet');
    const providers=(await this.router.candidates(country)).filter(p=>p.vendor!=='DOJAH'||country==='NG'&&(documentType==='NIN'||documentType==='BVN'&&process.env.DOJAH_BVN_ENABLED==='true'));
    if(!providers.length)throw new ServiceUnavailableException('Identity verification is not available for this country yet');
    const check=await this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'identity:'+memberId},0))::text`;
      const old=await tx.verificationCheck.findUnique({where:{requestKey}});
      if(old){if(old.memberId!==memberId||old.environment!==environment||old.country!==country||old.documentType!==documentType)throw new ConflictException('This verification request is already in use');return old;}
      if(await tx.verificationCheck.count({where:{memberId,checkType:'ID_DOCUMENT',createdAt:{gt:new Date(Date.now()-86400000)}}})>=3)throw new ConflictException('Please try verification again tomorrow');
      return tx.verificationCheck.create({data:{environment,memberId,requestKey,country,documentType,tier:'IDENTITY',checkType:'ID_DOCUMENT',provider:providers[0].vendor,expiresAt:new Date(Date.now()+30*60000)}});
    });
    if(check.outcome!=='PENDING')return {checkId:check.id,outcome:check.outcome};
    const lease=randomUUID();
    if(!(await this.db.verificationCheck.updateMany({where:{id:check.id,outcome:'PENDING',processingToken:null},data:{processingToken:lease,processingUntil:new Date(Date.now()+120000)}})).count)
      throw new ConflictException('Your identity check is already starting');
    try{
      for(const provider of providers){
        let selfie:Buffer|undefined;
        if(provider.vendor==='DOJAH')selfie=await sharp(await this.photos.approvedReference(memberId,token)).rotate().resize(1024,1024,{fit:'inside'}).jpeg().toBuffer();
        await this.costs.reserve(check.id,provider.vendor,'ID_DOCUMENT');
        await this.db.verificationCheck.update({where:{id:check.id},data:{provider:provider.vendor}});
        let session;
        try{session=await provider.start({checkId:check.id,memberId,country,documentType,documentNumber,selfie});}
        catch(error){
          if(error instanceof IdentityProviderError&&!error.ambiguous&&error.retryable)continue;
          await this.db.verificationCheck.update({where:{id:check.id},data:{outcome:'NEEDS_REVIEW'}});
          await this.db.trustReviewCase.create({data:{memberId,checkId:check.id,kind:'VERIFICATION_REVIEW',reasonCode:'PROVIDER_SUBMISSION_REVIEW'}});
          throw new ServiceUnavailableException('Your identity check needs review. Please do not submit it again');
        }
        await this.db.verificationCheck.update({where:{id:check.id},data:{providerReference:session.reference,outcome:'IN_PROGRESS'}});
        if(session.result)await this.decide(check.id,session.result,documentNumber);
        return {checkId:check.id,provider:provider.vendor,token:session.token,outcome:session.result?.state??'IN_PROGRESS',environment,
          ...(provider.vendor==='SMILE_ID'?{callbackUrl:process.env.SMILE_CALLBACK_URL,partnerDetails:{partner_id:process.env.SMILE_PARTNER_ID,name:'DexxaDate',logo_url:process.env.TRUST_BRAND_LOGO_URL,policy_url:process.env.TRUST_PRIVACY_URL,theme_color:'#dca6b2'}}:{})};
      }
      await this.db.verificationCheck.update({where:{id:check.id},data:{outcome:'FAILED'}});
      throw new ServiceUnavailableException('Identity checks are temporarily unavailable');
    }finally{await this.db.verificationCheck.updateMany({where:{id:check.id,processingToken:lease},data:{processingToken:null,processingUntil:null}});}
  }
  async refresh(memberId:string,id:string){
    const check=await this.db.verificationCheck.findFirst({where:{id,memberId,environment:trustEnvironment()}});
    if(!check?.providerReference)throw new BadRequestException('Identity check unavailable');
    if(check.outcome!=='IN_PROGRESS')return {outcome:check.outcome};
    if(check.provider==='DOJAH'||check.provider==='SMILE_ID')return {outcome:check.outcome};
    const result=await this.router.provider(check.provider).result({checkId:id,memberId,country:check.country!,documentType:check.documentType!},check.providerReference);
    if(result.state!=='IN_PROGRESS')await this.decide(id,result,result.documentNumber);
    return {outcome:result.state};
  }
  async decide(id:string,result:IdentityResult,documentNumber?:string){
    if(result.state==='IN_PROGRESS')return;
    const environment=trustEnvironment();
    await this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM verification_checks WHERE id=${id}::uuid FOR UPDATE`;
      const check=await tx.verificationCheck.findFirst({where:{id,environment,outcome:'IN_PROGRESS'}});
      if(!check||check.providerReference!==result.reference)return;
      const memberId=check.memberId;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-member:'+memberId},0))::text`;
      if(!await tx.consentReceipt.findFirst({where:{memberId,purpose:'ID_VERIFICATION',withdrawnAt:null}}))throw new ForbiddenException('Identity consent has been withdrawn');
      let state=result.state;
      if(state==='PASSED'&&(result.adult!==true||result.expiresAt&&result.expiresAt<=new Date()))state='NEEDS_REVIEW';
      if(state==='PASSED'&&documentNumber){
        const digest=documentDigest(check.country!,check.documentType!,documentNumber);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${digest.toString('hex')},0))::text`;
        const owner=await tx.identityDocumentProof.findUnique({where:{digest}});
        if(owner&&owner.memberId!==memberId)state='NEEDS_REVIEW';
        else await tx.identityDocumentProof.upsert({where:{digest},create:{digest,memberId,country:check.country!,documentType:check.documentType!},update:{}});
      }
      await tx.verificationCheck.update({where:{id},data:{outcome:state,decidedAt:new Date(),expiresAt:result.expiresAt??null}});
      const tiers=['IDENTITY',...(result.adult!==undefined?['AGE']:[])] as Array<'IDENTITY'|'AGE'>;
      for(const tier of tiers){
        const outcome=tier==='AGE'?(result.adult?'PASSED':'FAILED'):state;
        await tx.memberVerification.upsert({where:{memberId_tier:{memberId,tier}},create:{environment,memberId,tier,outcome,decidedAt:new Date(),expiresAt:result.expiresAt},
          update:{environment,outcome,decidedAt:new Date(),expiresAt:result.expiresAt,version:{increment:1}}});
      }
      if(state==='NEEDS_REVIEW'||result.adult===false){
        const review=await tx.trustReviewCase.create({data:{memberId,checkId:id,kind:'VERIFICATION_REVIEW',reasonCode:result.adult===false?'CONFIRMED_UNDER_18':'IDENTITY_REVIEW'}});
        if(result.adult===false)await tx.visibilityRestriction.create({data:{memberId,caseId:review.id,createdBy:memberId}});
      }
      await tx.accessAudit.create({data:{service:'identity-verification',action:'verification.result',targetType:'verification_check',targetId:id,requestId:randomUUID()}});
    });
  }
  async sumsubWebhook(raw:Buffer,signature:string,algorithm:string){
    const event=sumsubEvent(raw,signature,algorithm);
    if(!z.uuid().safeParse(event.checkId).success)throw new IdentityProviderError();
    if(event.type==='applicantDeleted'){
      const environment=trustEnvironment();
      if(!this.cleanup||event.sandbox!==(environment==='SANDBOX'))throw new IdentityProviderError();
      // Unknown records include deliveries retried after local erasure.
      if(!await this.db.verificationCheck.findUnique({where:{id:event.checkId}}))return;
      await this.cleanup.recordIdentity(event.checkId,'SUMSUB',environment,'provider_webhook',createHash('sha256').update(raw).digest('hex'),event.reference);return;
    }
    this.router.provider('SUMSUB');
    const check=await this.db.verificationCheck.findFirst({where:{id:event.checkId,provider:'SUMSUB',environment:trustEnvironment(),providerReference:event.reference}});
    if(!check)throw new BadRequestException('Unknown identity check');
    await this.db.trustProviderWebhook.createMany({data:[{provider:'SUMSUB',checkId:check.id,digest:createHash('sha256').update(raw).digest('hex'),evidence:{reference:event.reference}}],skipDuplicates:true});
  }
  async smileWebhook(raw:Buffer,signature:string,timestamp:string){
    const adapter=this.router.provider('SMILE_ID') as SmileIdentity;
    const {checkId,result}=await adapter.webhook(raw,signature,timestamp);
    const check=await this.db.verificationCheck.findFirst({where:{id:checkId,provider:'SMILE_ID',environment:trustEnvironment()}});
    if(!check||check.providerReference!==check.id&&check.providerReference!==result.reference)throw new BadRequestException('Unknown identity check');
    await this.db.$transaction(async tx=>{
      await tx.verificationCheck.updateMany({where:{id:checkId,outcome:'IN_PROGRESS',providerReference:check.id},data:{providerReference:result.reference}});
      const evidence={...result,expiresAt:result.expiresAt?.toISOString()??null};
      await tx.trustProviderWebhook.createMany({data:[{provider:'SMILE_ID',checkId,digest:createHash('sha256').update(raw).digest('hex'),evidence}],skipDuplicates:true});
    });
  }
  async tick(){
    for(const row of await this.db.trustProviderWebhook.findMany({where:{processedAt:null,attempts:{lt:10},OR:[{leaseUntil:null},{leaseUntil:{lt:new Date()}}]},take:10,orderBy:{receivedAt:'asc'}})){
      if(!(await this.db.trustProviderWebhook.updateMany({where:{id:row.id,processedAt:null,OR:[{leaseUntil:null},{leaseUntil:{lt:new Date()}}]},data:{leaseUntil:new Date(Date.now()+60000),attempts:{increment:1}}})).count)continue;
      try{
        const check=await this.db.verificationCheck.findUniqueOrThrow({where:{id:row.checkId}});
        if(row.provider==='SMILE_ID'){
          const data=row.evidence as any;
          await this.decide(check.id,{...data,expiresAt:data.expiresAt?new Date(data.expiresAt):undefined});
        }else await this.refresh(check.memberId,check.id);
        await this.db.trustProviderWebhook.update({where:{id:row.id},data:{processedAt:new Date(),leaseUntil:null}});
      }catch{}
    }
  }
}

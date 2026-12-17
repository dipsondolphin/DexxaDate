import { Injectable, BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { VerificationCosts } from './verification-costs';
import { Database } from './database';
import { AwsFaceVerification } from './aws-face';
import { providerJson } from './provider-json';
import { randomUUID } from 'node:crypto';
import { trustEnvironment, responseBytes } from './trust-policy';
import { trustedServiceUrl } from './service-url';

@Injectable()
export class PhotoVerification {
  constructor(private db:Database,private aws:AwsFaceVerification,private costs:VerificationCosts){}
  private origin(){
    const u=trustedServiceUrl(process.env.TRUST_PROFILE_ORIGIN??'');
    if(u.pathname!=='/')throw Error('Trusted profile origin required');
    return u.origin;
  }
  private async json(path:string,token:string){
    const response=await fetch(this.origin()+path,{headers:{Authorization:token},redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new ServiceUnavailableException('Your profile could not be checked');
    return providerJson(response,131072) as Promise<any>;
  }
  async create(memberId:string,requestKey:string,token:string,photos:string[]){
    const receipt=await this.db.consentReceipt.findFirst({where:{memberId,purpose:'BIOMETRIC_VERIFICATION',withdrawnAt:null,noticeVersion:process.env.TRUST_NOTICE_VERSION}});
    if(!receipt)throw new ForbiddenException('Your consent is required before the camera check');
    const contact=await this.db.memberVerification.findUnique({where:{memberId_tier:{memberId,tier:'CONTACT'}}});
    const rule=await this.db.verificationTriggerRule.findUnique({where:{trigger_tier:{trigger:'PROFILE_COMPLETE',tier:'PHOTO'}}});
    if(contact?.environment!==trustEnvironment()||contact.outcome!=='PASSED'||!rule?.enabled)throw new ConflictException('Complete contact verification first');
    const [profile,gallery]=await Promise.all([this.json('/profiles/me',token),this.json('/profiles/me/media',token)]);
    if(profile.id!==memberId||!Number.isFinite(profile.completion?.percent)||profile.completion?.percent<(rule.threshold??80)||!Array.isArray(gallery.items)||
      photos.length<3||photos.length>10||new Set(photos).size!==photos.length||
      photos.some(id=>!gallery.items.some((p:any)=>p.id===id&&p.status==='approved'&&p.kind==='photo')))
      throw new ConflictException('Complete your profile and choose at least three approved photos');
    let check=await this.db.verificationCheck.findUnique({where:{requestKey}});
    if(check&&(check.environment!==trustEnvironment()||check.memberId!==memberId||check.checkType!=='PHOTO_LIVENESS'||check.profilePhotoIds.join(',')!==photos.join(',')))
      throw new ConflictException('This verification request is already in use');
    if(!check){
      check=await this.db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'photo:'+memberId},0))::text`;
        const existing=await tx.verificationCheck.findUnique({where:{requestKey}});
        if(existing)throw new ConflictException('This verification request is already in use');
        const recent=await tx.verificationCheck.count({where:{memberId,checkType:'PHOTO_LIVENESS',createdAt:{gt:new Date(Date.now()-3600000)}}});
        if(recent>=3)throw new ConflictException('Please try verification again later');
        return tx.verificationCheck.create({data:{environment:trustEnvironment(),memberId,requestKey,tier:'PHOTO',checkType:'PHOTO_LIVENESS',provider:'REKOGNITION',profilePhotoIds:photos,expiresAt:new Date(Date.now()+180000)}});
      });
    }
    if(check.expiresAt&&check.expiresAt<=new Date())throw new ConflictException('Start a new camera check');
    if(!check.providerReference)await this.costs.reserve(check.id,'REKOGNITION','PHOTO_LIVENESS');
    const session=check.providerReference?{sessionId:check.providerReference,region:process.env.TRUST_AWS_REGION}:await this.aws.create(check.id);
    await this.db.verificationCheck.update({where:{id:check.id},data:{providerReference:session.sessionId,outcome:'IN_PROGRESS'}});
    return {checkId:check.id,...session};
  }
  private async threshold(key:string){
    const policy=await this.db.verificationThreshold.findUnique({where:{policyKey:key}});
    if(!policy?.enabled)throw new ServiceUnavailableException('Verification is awaiting review configuration');
    return policy.thresholdBps/100;
  }
  async complete(memberId:string,id:string,token:string){
    const check=await this.db.verificationCheck.findFirst({where:{environment:trustEnvironment(),id,memberId,provider:'REKOGNITION'}});
    if(!check?.providerReference)throw new BadRequestException('Camera check unavailable');
    if(['PASSED','FAILED','NEEDS_REVIEW'].includes(check.outcome))return {outcome:check.outcome};
    if(!await this.db.consentReceipt.findFirst({where:{memberId,purpose:'BIOMETRIC_VERIFICATION',withdrawnAt:null}}))
      throw new ForbiddenException('Camera consent has been withdrawn');
    const leaseToken=randomUUID();
    const claimed=await this.db.verificationCheck.updateMany({where:{id,outcome:{in:['PENDING','IN_PROGRESS']},
      OR:[{processingUntil:null},{processingUntil:{lt:new Date()}}]},data:{processingToken:leaseToken,processingUntil:new Date(Date.now()+180000)}});
    if(!claimed.count)throw new ConflictException('Your camera check is already being processed');
    try{
    const [livenessThreshold,matchThreshold]=await Promise.all([this.threshold('liveness'),this.threshold('photo_similarity')]);
    const result=await this.aws.results(check.providerReference);
    if(['FAILED','EXPIRED'].includes(result.Status??'')){
      await this.db.verificationCheck.update({where:{id},data:{outcome:'FAILED',decidedAt:new Date()}});
      return {outcome:'FAILED'};
    }
    if(result.Status!=='SUCCEEDED')return {outcome:'IN_PROGRESS'};
    const object=result.ReferenceImage?.S3Object;
    const keys=[object?.Name,...(result.AuditImages??[]).map(image=>image.S3Object?.Name)].filter((k):k is string=>Boolean(k));
    if(keys.some(key=>!key.startsWith(check.id+'/')))throw new ConflictException('Verification storage reference changed');
    for(const key of keys)await this.db.verificationResource.upsert({where:{kind_resourceKey:{kind:'LIVENESS_OBJECT',resourceKey:key}},
      create:{checkId:id,kind:'LIVENESS_OBJECT',resourceKey:key,purgeAfter:new Date()},update:{}});
    try{
      const gallery=await this.json('/profiles/me/media',token);
      if(check.profilePhotoIds.some(id=>!gallery.items?.some((p:any)=>p.id===id&&p.status==='approved')))throw new ConflictException('Your photos changed');
      await this.costs.reserve(id,'REKOGNITION','PHOTO_MATCH',check.profilePhotoIds.length*2);
      await this.costs.reserve(id,'REKOGNITION','AGE_ESTIMATE',2);
      const reference=await this.aws.reference(result);
      let matched=(result.Confidence??0)>=livenessThreshold;
      for(const photoId of check.profilePhotoIds){
        const response=await fetch(this.origin()+'/profiles/media/'+photoId+'/content',{headers:{Authorization:token},redirect:'error',signal:AbortSignal.timeout(5000)});
        if(!response.ok||!(response.headers.get('content-type')??'').startsWith('image/'))throw new ConflictException('Your selected photos changed');
        const bytes=await responseBytes(response,4*1024*1024);
        const comparison=await this.aws.compare(reference,bytes);
        matched&&=comparison.matches.length===1&&comparison.unmatched.length===0&&(comparison.matches[0].Similarity??0)>=matchThreshold;
      }
      const faces=await this.aws.age(reference);
      const adult=faces.length===1&&(faces[0].AgeRange?.Low??0)>=18;
      const duplicateConsent=await this.db.consentReceipt.findFirst({where:{memberId,purpose:'FACE_DEDUPLICATION',withdrawnAt:null}});
      if(matched&&adult&&duplicateConsent&&process.env.TRUST_DEDUP_ENABLED==='true'){
        const policy=await this.db.retentionPolicy.findUnique({where:{dataClass:'FACE_COLLECTION_TEMPLATE'}});
        if(!policy?.enabled||policy.ttlSeconds<60||policy.ttlSeconds>90*86400)throw new ServiceUnavailableException('Face comparison retention is awaiting approval');
        await this.costs.reserve(id,'REKOGNITION','PHOTO_MATCH',2);
        const threshold=await this.threshold('duplicate_face');
        const duplicates=await this.aws.duplicates(reference);
        if(duplicates.some(face=>(face.Similarity??0)>=threshold&&face.Face?.ExternalImageId!==memberId)){
          matched=false;
          await this.db.trustRiskSignal.createMany({data:[{memberId,kind:'DUPLICATE_FACE',sourceEventId:id,score:50,policyVersion:'v1',expiresAt:new Date(Date.now()+30*86400000)}],skipDuplicates:true});
        }else{
          const faceId=await this.aws.index(reference,memberId);
          if(!faceId)throw new ConflictException('Face comparison needs another attempt');
          try{await this.db.verificationResource.create({data:{checkId:id,kind:'FACE_COLLECTION_ENTRY',resourceKey:faceId,purgeAfter:new Date(Date.now()+policy.ttlSeconds*1000)}});}
          catch(error){await this.aws.removeFace(faceId);throw error;}
        }
      }
      const outcome=matched?'PASSED':'NEEDS_REVIEW';
      await this.db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-member:'+memberId},0))::text`;
        const consent=await tx.consentReceipt.findFirst({where:{memberId,purpose:'BIOMETRIC_VERIFICATION',withdrawnAt:null}});
        if(!consent)throw new ForbiddenException('Camera consent was withdrawn');
        await tx.verificationCheck.update({where:{id},data:{outcome,scoreBand:matched?'HIGH':'LOW',decidedAt:new Date()}});
        for(const [tier,state] of [['PHOTO',outcome],['AGE',adult?'PASSED':'NEEDS_REVIEW']] as const){
          if(tier==='AGE'){
            const previous=await tx.memberVerification.findUnique({where:{memberId_tier:{memberId,tier:'AGE'}}});
            if(previous?.outcome==='FAILED'||previous?.outcome==='PASSED')continue;
          }
          await tx.memberVerification.upsert({where:{memberId_tier:{memberId,tier}},create:{environment:trustEnvironment(),memberId,tier,outcome:state,decidedAt:new Date()},
            update:{environment:trustEnvironment(),outcome:state,decidedAt:new Date(),version:{increment:1}}});
        }
        if(!matched||!adult)await tx.trustReviewCase.create({data:{memberId,checkId:id,kind:'VERIFICATION_REVIEW',reasonCode:adult?'PHOTO_REVIEW':'AGE_ASSURANCE_REVIEW'}});
        await tx.accessAudit.create({data:{service:'photo-verification',action:'verification.result',targetType:'verification_check',targetId:id,requestId:randomUUID()}});
      });
      return {outcome,ageOutcome:adult?'PASSED':'NEEDS_REVIEW'};
    }finally{
      for(const key of keys){
        try{await this.aws.removeObject(key);await this.db.verificationResource.update({where:{kind_resourceKey:{kind:'LIVENESS_OBJECT',resourceKey:key}},data:{deletedAt:new Date()}});}catch{}
      }
    }
    }finally{
      await this.db.verificationCheck.updateMany({where:{id,processingToken:leaseToken},data:{processingToken:null,processingUntil:null}});
    }
  }
  async cleanup(){
    const rows=await this.db.verificationResource.findMany({where:{deletedAt:null,purgeAfter:{lte:new Date()}},take:50});
    for(const item of rows){
      try{if(item.kind==='LIVENESS_OBJECT')await this.aws.removeObject(item.resourceKey);else await this.aws.removeFace(item.resourceKey);
        await this.db.verificationResource.update({where:{id:item.id},data:{deletedAt:new Date()}});}catch{}
    }
  }
  async approvedReference(memberId:string,token:string){
    const check=await this.db.verificationCheck.findFirst({where:{memberId,environment:trustEnvironment(),provider:'REKOGNITION',outcome:'PASSED'},orderBy:{decidedAt:'desc'}});
    const id=check?.profilePhotoIds[0];
    if(!id)throw new ConflictException('Complete your photo verification first');
    const gallery=await this.json('/profiles/me/media',token);
    if(!gallery.items?.some((p:any)=>p.id===id&&p.status==='approved'&&p.kind==='photo'))throw new ConflictException('Your approved photo changed');
    const response=await fetch(this.origin()+'/profiles/media/'+id+'/content',{headers:{Authorization:token},redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!response.ok||!(response.headers.get('content-type')??'').startsWith('image/'))throw new ConflictException('Your approved photo is unavailable');
    return responseBytes(response,4*1024*1024);
  }
}

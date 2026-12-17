import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { Database } from './database';
import { trustEnvironment } from './trust-policy';

@Injectable()
export class TrustService {
  constructor(private db:Database){}
  async status(memberId:string){
    const environment=trustEnvironment(),now=new Date();
    const tiers=await this.db.memberVerification.findMany({where:{memberId,environment}});
    const valid=(tier:string)=>tiers.some(t=>t.tier===tier&&t.outcome==='PASSED'&&(!t.expiresAt||t.expiresAt>now));
    const confirmedAdult=valid('AGE');
    const checks=await this.db.verificationCheck.findMany({where:{memberId,environment},orderBy:{createdAt:'desc'},take:10,
      select:{id:true,tier:true,outcome:true,createdAt:true,decidedAt:true}});
    const canReview=Boolean(await this.db.staffRoleAssignment.findFirst({where:{memberId,role:{in:['TRUST_REVIEWER','GLOBAL_ADMIN']},revokedAt:null}}));
    return {canReview,environment,tiers:tiers.map(({tier,outcome,expiresAt})=>({tier,outcome,expiresAt})),checks,
      badges:{photoVerified:environment==='LIVE'&&valid('PHOTO'),idVerified:environment==='LIVE'&&valid('IDENTITY')&&confirmedAdult},
      noticeVersion:process.env.TRUST_NOTICE_VERSION,notice:process.env.TRUST_NOTICE_TEXT,
      cameraEnabled:process.env.PHOTO_VERIFICATION_ENABLED==='true',identityEnabled:process.env.ID_VERIFICATION_ENABLED==='true'};
  }
  async consent(memberId:string,purpose:'BIOMETRIC_VERIFICATION'|'ID_VERIFICATION'|'FACE_DEDUPLICATION',version:string){
    if(!version||version!==process.env.TRUST_NOTICE_VERSION)throw new ForbiddenException('Please read the current privacy notice');
    await this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-member:'+memberId},0))::text`;
      const current=await tx.consentReceipt.findFirst({where:{memberId,purpose,withdrawnAt:null}});
      if(current?.noticeVersion===version)return;
      if(current)await tx.consentReceipt.update({where:{id:current.id},data:{withdrawnAt:new Date()}});
      await tx.consentReceipt.create({data:{memberId,purpose,noticeVersion:version}});
      await tx.accessAudit.create({data:{actorId:memberId,action:'consent.granted',targetType:'member',targetId:memberId,requestId:randomUUID()}});
    });
    return {saved:true};
  }
  async withdraw(memberId:string,purpose:'BIOMETRIC_VERIFICATION'|'ID_VERIFICATION'|'FACE_DEDUPLICATION'){
    await this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'trust-member:'+memberId},0))::text`;
      await tx.consentReceipt.updateMany({where:{memberId,purpose,withdrawnAt:null},data:{withdrawnAt:new Date()}});
      const tiers=purpose==='BIOMETRIC_VERIFICATION'?['PHOTO','AGE','IDENTITY']:purpose==='ID_VERIFICATION'?['IDENTITY']:[];
      await tx.memberVerification.updateMany({where:{memberId,tier:{in:tiers as any},outcome:{not:'FAILED'}},data:{outcome:'REVOKED',version:{increment:1}}});
      const checks=await tx.verificationCheck.findMany({where:{memberId},select:{id:true}});
      await tx.verificationResource.updateMany({where:{checkId:{in:checks.map(c=>c.id)},deletedAt:null,
        ...(purpose==='FACE_DEDUPLICATION'?{kind:'FACE_COLLECTION_ENTRY' as const}:{})},data:{purgeAfter:new Date()}});
      await tx.accessAudit.create({data:{actorId:memberId,action:'consent.withdrawn',targetType:'member',targetId:memberId,requestId:randomUUID()}});
    });
    return {withdrawn:true};
  }
  async risk(memberId:string){
    const rows=await this.db.trustRiskSignal.findMany({where:{memberId,expiresAt:{gt:new Date()}}});
    // Each signal category is capped, so repeated reports or failures cannot create an unbounded score.
    const categories=new Map<string,number>();
    for(const row of rows)categories.set(row.kind,Math.max(categories.get(row.kind)??0,Math.min(100,Math.max(0,row.score))));
    const score=Math.min(100,[...categories.values()].reduce((a,b)=>a+b,0));
    return {score,band:score>=70?'HIGH':score>=30?'MEDIUM':'LOW',signals:[...categories.keys()]};
  }
  async recordDevice(memberId:string,device:string){
    const key=process.env.TRUST_DEVICE_HASH_KEY??'';
    if(key.length<48)throw Error('Device digest key required');
    const digest=createHmac('sha256',key).update(device).digest(),now=new Date();
    const recent=await this.db.trustRiskSignal.findMany({where:{kind:'DEVICE_REUSE',deviceDigest:digest,expiresAt:{gt:now}},select:{memberId:true},take:20});
    const distinct=new Set(recent.map(r=>r.memberId));distinct.add(memberId);
    await this.db.trustRiskSignal.create({data:{memberId,kind:'DEVICE_REUSE',deviceDigest:digest,sourceEventId:randomUUID(),score:distinct.size>2?20:0,
      policyVersion:'v1',expiresAt:new Date(Date.now()+30*86400000)}});
    // Device IDs are advisory and rotatable; shared devices never cause an automatic ban.
    return {recorded:true};
  }
  async report(memberId:string,targetId:string,reason:string){
    if(memberId===targetId)throw new ForbiddenException('Choose another member');
    const previous=await this.db.trustReviewCase.findFirst({where:{memberId:targetId,reporterId:memberId,kind:'MEMBER_REPORT',status:{not:'CLOSED'},reasonCode:reason}});
    const row=previous??await this.db.trustReviewCase.create({data:{memberId:targetId,reporterId:memberId,kind:'MEMBER_REPORT',reasonCode:reason}});
    return {reference:row.id};
  }
  async block(memberId:string,targetId:string){
    if(memberId===targetId)throw new ForbiddenException();
    await this.db.memberBlock.upsert({where:{blockerId_blockedId:{blockerId:memberId,blockedId:targetId}},create:{blockerId:memberId,blockedId:targetId},update:{}});
    return {blocked:true};
  }
  async access(memberId:string,otherId?:string){
    if(await this.db.privacyErasureFence.findFirst({where:{memberId:{in:otherId?[memberId,otherId]:[memberId]}}}))return {allowed:false};
    const age=await this.db.memberVerification.findUnique({where:{memberId_tier:{memberId,tier:'AGE'}}});
    const restricted=await this.db.visibilityRestriction.findFirst({where:{memberId,liftedAt:null,startsAt:{lte:new Date()},OR:[{endsAt:null},{endsAt:{gt:new Date()}}]}});
    const blocked=otherId?await this.db.memberBlock.findFirst({where:{OR:[{blockerId:memberId,blockedId:otherId},{blockerId:otherId,blockedId:memberId}]}}):null;
    return {allowed:!(age?.environment===trustEnvironment()&&age.outcome==='FAILED')&&!restricted&&!blocked};
  }
  async visible(memberId:string,ids:string[]){
    const now=new Date();
    const [restrictions,underage,blocks,erased]=await Promise.all([
      this.db.visibilityRestriction.findMany({where:{memberId:{in:ids},liftedAt:null,startsAt:{lte:now},OR:[{endsAt:null},{endsAt:{gt:now}}]},select:{memberId:true}}),
      this.db.memberVerification.findMany({where:{environment:trustEnvironment(),memberId:{in:ids},tier:'AGE',outcome:'FAILED'},select:{memberId:true}}),
      this.db.memberBlock.findMany({where:{OR:[{blockerId:memberId,blockedId:{in:ids}},{blockedId:memberId,blockerId:{in:ids}}]},select:{blockerId:true,blockedId:true}}),
      this.db.privacyErasureFence.findMany({where:{memberId:{in:ids}},select:{memberId:true}}),
    ]);
    const hidden=new Set([...restrictions,...underage,...erased].map(r=>r.memberId));for(const b of blocks)hidden.add(b.blockerId===memberId?b.blockedId:b.blockerId);
    return {ids:ids.filter(id=>!hidden.has(id))};
  }
  async dashboard(actorId:string){
    const environment=trustEnvironment(),now=new Date();
    const [cases,costs,users,cleanup,dead]=await Promise.all([
      this.db.trustReviewCase.findMany({where:{status:{not:'CLOSED'}},orderBy:{createdAt:'asc'},take:50}),
      this.db.verificationCost.groupBy({by:['provider','currency'],where:{environment,incurredAt:{gte:new Date(Date.now()-30*86400000)}},_sum:{costMinor:true},_count:true}),
      this.db.verificationReportingDay.aggregate({where:{day:{gte:new Date(Date.now()-30*86400000)}},_sum:{activeUsers:true}}),
      this.db.verificationResource.count({where:{deletedAt:null,purgeAfter:{lt:now}}}),
      this.db.trustProviderWebhook.count({where:{processedAt:null,attempts:{gte:10}}}),
    ]);
    await this.db.accessAudit.create({data:{actorId,action:'trust.dashboard.read',targetType:'member',targetId:actorId,requestId:randomUUID()}});
    const userDays=users._sum.activeUsers??0;
    return {environment,cases,costs:costs.map(c=>({...c,_sum:{costMinor:String(c._sum.costMinor??0)},per1000ActiveUserDaysMinor:userDays?String((c._sum.costMinor??0n)*1000n/BigInt(userDays)):null})),
      activeUserDays:userDays,overdueCleanup:cleanup,failedDeliveries:dead};
  }
  async review(actorId:string,id:string,decision:'CLOSE'|'RESTRICT'|'LIFT'){
    return this.db.$transaction(async tx=>{
      const item=await tx.trustReviewCase.findUnique({where:{id}});if(!item)throw new NotFoundException();
      const age=await tx.memberVerification.findUnique({where:{memberId_tier:{memberId:item.memberId,tier:'AGE'}}});
      if(decision==='LIFT'&&age?.outcome==='FAILED')throw new ForbiddenException('A confirmed age restriction requires an independently verified correction');
      if(decision==='RESTRICT')await tx.visibilityRestriction.create({data:{memberId:item.memberId,caseId:id,createdBy:actorId}});
      if(decision==='LIFT')await tx.visibilityRestriction.updateMany({where:{memberId:item.memberId,caseId:id,liftedAt:null},data:{liftedAt:new Date()}});
      await tx.trustReviewCase.update({where:{id},data:{status:'CLOSED',closedAt:new Date(),assignedTo:actorId}});
      await tx.accessAudit.create({data:{actorId,action:'trust.review.'+decision.toLowerCase(),targetType:'review_case',targetId:id,requestId:randomUUID()}});
      return {saved:true};
    });
  }
}

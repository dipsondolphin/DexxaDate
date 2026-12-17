const {PrismaClient}=require('@prisma/client');
const {randomUUID,randomBytes}=require('node:crypto');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.TRUST_ENVIRONMENT='SANDBOX';
process.env.OTP_HASH_KEY=randomBytes(48).toString('hex');
process.env.TRUST_DOCUMENT_HASH_KEY=randomBytes(48).toString('hex');
process.env.TRUST_DEVICE_HASH_KEY=randomBytes(48).toString('hex');
process.env.TRUST_REDIS_URL=process.env.TRUST_TEST_REDIS_URL??'redis://127.0.0.1:56389/1';
process.env.OTP_CHANNELS='WHATSAPP,SMS,VOICE';
process.env.TRUST_NOTICE_VERSION='qa-v1';
const {ContactVerification}=require('../dist/contacts');
const {PhotoVerification}=require('../dist/photo-verification');
const {VerificationCosts}=require('../dist/verification-costs');
const {TrustService}=require('../dist/trust-service');
const {IdentityVerification,VerificationRouter}=require('../dist/identity-verification');
const {adultOn,IdentityProviderError}=require('../dist/identity-provider');
const db=new PrismaClient(),sent=[];
const contact=new ContactVerification(db,{send:async(phone,code,channel)=>{sent.push({phone,code,channel});if(channel==='WHATSAPP')throw Error('Not delivered');return 'message-id';}},
  {member:async()=>({active:true,emailVerified:true,email:'qa@example.test'})});
let counter=Number(BigInt('0x'+randomBytes(4).toString('hex'))%100000000n);
const phone=()=>'+23480'+String(++counter).padStart(8,'0');
const request=(member,p=phone(),device=randomUUID())=>contact.request(member,p,randomUUID(),device);
const trust=new TrustService(db);
beforeAll(async()=>{
  for(const key of ['liveness','photo_similarity','duplicate_face'])await db.verificationThreshold.upsert({where:{policyKey:key},create:{policyKey:key,enabled:true,thresholdBps:9000},update:{enabled:true,thresholdBps:9000}});
  for(const [trigger,tier] of [['PROFILE_COMPLETE','PHOTO'],['BADGE_REQUEST','IDENTITY']])await db.verificationTriggerRule.update({where:{trigger_tier:{trigger,tier}},data:{enabled:true,threshold:80}});
});
afterAll(async()=>{contact.onModuleDestroy();await db.$disconnect();});
test('OTP falls back in order and persists only HMACs',async()=>{
  const member=randomUUID(),number=phone(),before=sent.length,result=await request(member,number);
  expect(sent.slice(before).map(s=>s.channel)).toEqual(['WHATSAPP','SMS']);
  const record=await db.contactChallenge.findUnique({where:{id:result.challengeId}});
  expect(record.channel).toBe('SMS');expect(Buffer.from(record.proofDigest).toString()).not.toContain(sent.at(-1).code);
  expect(JSON.stringify(record)).not.toContain(number);
  expect(await contact.verify(member,result.challengeId,sent.at(-1).code)).toMatchObject({complete:true});
  await expect(contact.verify(member,result.challengeId,sent.at(-1).code)).rejects.toThrow('invalid or expired');
});
test('five bad guesses consume attempts and lock even the right code',async()=>{
  const member=randomUUID(),result=await request(member),correct=sent.at(-1).code;
  const wrong=correct==='000000'?'111111':'000000';
  for(let i=0;i<5;i++)await expect(contact.verify(member,result.challengeId,wrong)).rejects.toThrow();
  expect((await db.contactChallenge.findUnique({where:{id:result.challengeId}})).attempts).toBe(5);
  await expect(contact.verify(member,result.challengeId,correct)).rejects.toThrow();
});
test('OTP expiry, ownership and phone cooldown are enforced',async()=>{
  const member=randomUUID(),number=phone(),result=await request(member,number),code=sent.at(-1).code;
  await expect(contact.verify(randomUUID(),result.challengeId,code)).rejects.toThrow();
  await expect(request(member,number)).rejects.toThrow('wait');
  await db.contactChallenge.update({where:{id:result.challengeId},data:{expiresAt:new Date(Date.now()-1)}});
  await expect(contact.verify(member,result.challengeId,code)).rejects.toThrow();
});
test('phone proof cannot be claimed by a second member',async()=>{
  const first=randomUUID(),second=randomUUID(),number=phone(),a=await request(first,number);
  await contact.verify(first,a.challengeId,sent.at(-1).code);
  const id=randomUUID(),code='123456';
  await db.contactChallenge.create({data:{id,memberId:second,channel:'SMS',provider:'TERMII',targetDigest:contact.digest('phone:'+number),proofDigest:contact.digest(id+':'+code),keyVersion:'v1',maxAttempts:5,expiresAt:new Date(Date.now()+10000)}});
  await expect(contact.verify(second,id,code)).rejects.toThrow();
  expect(await db.memberPhoneProof.findUnique({where:{memberId:second}})).toBeNull();
});
test('unverified email cannot complete contact tier',async()=>{
  const member=randomUUID(),service=new ContactVerification(db,{send:async()=>''},{member:async()=>({active:true,emailVerified:false,email:'qa@example.test'})});
  try{expect(await service.status(member)).toMatchObject({complete:false,emailVerified:false});}finally{service.onModuleDestroy();}
});
test('device quota spans accounts',async()=>{
  const device=randomUUID();for(let i=0;i<5;i++)await request(randomUUID(),phone(),device);
  await expect(request(randomUUID(),phone(),device)).rejects.toThrow('wait');
});
function cameraFixture(age=25){
  const member=randomUUID(),photos=[randomUUID(),randomUUID(),randomUUID()];
  const aws={create:jest.fn(async()=>({sessionId:randomUUID(),region:'eu-west-1'})),results:jest.fn(async()=>({Status:'SUCCEEDED',Confidence:99,ReferenceImage:{Bytes:Buffer.from('qa')}})),
    reference:jest.fn(async()=>Buffer.from('qa')),compare:jest.fn(async()=>({matches:[{Similarity:99}],unmatched:[]})),age:jest.fn(async()=>[{AgeRange:{Low:age,High:age+10}}]),removeObject:jest.fn(),removeFace:jest.fn()};
  const service=new PhotoVerification(db,aws,{reserve:jest.fn()});
  service.json=async path=>path==='/profiles/me'?{id:member,completion:{percent:100}}:{items:photos.map(id=>({id,kind:'photo',status:'approved'}))};
  service.origin=()=> 'https://profiles.example.test';
  return {member,photos,aws,service};
}
async function ready(f){
  await db.memberVerification.create({data:{memberId:f.member,tier:'CONTACT',environment:'SANDBOX',outcome:'PASSED'}});
  await trust.consent(f.member,'BIOMETRIC_VERIFICATION','qa-v1');
}
test('photo checks require consent, contact and three distinct approved photos',async()=>{
  const f=cameraFixture();await expect(f.service.create(f.member,randomUUID(),'Bearer qa',f.photos)).rejects.toThrow('consent');
  await ready(f);await expect(f.service.create(f.member,randomUUID(),'Bearer qa',[f.photos[0],f.photos[0],f.photos[1]])).rejects.toThrow('three approved');
  await expect(f.service.create(f.member,randomUUID(),'Bearer qa',f.photos.slice(0,2))).rejects.toThrow();
});
test('liveness verdict is fetched server-side, compared with all photos and never becomes a live sandbox badge',async()=>{
  const f=cameraFixture();await ready(f);const key=randomUUID(),session=await f.service.create(f.member,key,'Bearer qa',f.photos);
  const old=global.fetch;global.fetch=jest.fn(async()=>new Response(Buffer.from('test-photo'),{headers:{'content-type':'image/webp'}}));
  try{
    expect(await f.service.complete(f.member,session.checkId,'Bearer qa')).toMatchObject({outcome:'PASSED',ageOutcome:'PASSED'});
    expect(f.aws.compare).toHaveBeenCalledTimes(3);
    await f.service.complete(f.member,session.checkId,'Bearer qa');expect(f.aws.results).toHaveBeenCalledTimes(1);
    expect((await trust.status(f.member)).badges).toEqual({photoVerified:false,idVerified:false});
    await expect(f.service.complete(randomUUID(),session.checkId,'Bearer qa')).rejects.toThrow();
  }finally{global.fetch=old;}
});
test('borderline age and low similarity go to review',async()=>{
  const f=cameraFixture(16);await ready(f);f.aws.compare.mockResolvedValue({matches:[{Similarity:50}],unmatched:[]});
  const session=await f.service.create(f.member,randomUUID(),'Bearer qa',f.photos),old=global.fetch;
  global.fetch=async()=>new Response('qa',{headers:{'content-type':'image/jpeg'}});
  try{expect(await f.service.complete(f.member,session.checkId,'Bearer qa')).toEqual({outcome:'NEEDS_REVIEW',ageOutcome:'NEEDS_REVIEW'});
    expect(await db.trustReviewCase.count({where:{memberId:f.member}})).toBe(1);
  }finally{global.fetch=old;}
});
test('withdrawing consent revokes badges and schedules retained faces for deletion',async()=>{
  const f=cameraFixture();await ready(f);const check=await db.verificationCheck.create({data:{memberId:f.member,requestKey:randomUUID(),tier:'PHOTO',provider:'REKOGNITION',checkType:'PHOTO_LIVENESS'}});
  const resource=await db.verificationResource.create({data:{checkId:check.id,kind:'FACE_COLLECTION_ENTRY',resourceKey:randomUUID(),purgeAfter:new Date(Date.now()+86400000)}});
  await trust.withdraw(f.member,'BIOMETRIC_VERIFICATION');
  expect((await db.verificationResource.findUnique({where:{id:resource.id}})).purgeAfter<=new Date()).toBe(true);
});
test('cost reservations serialize and never exceed the approved budget',async()=>{
  const costs=new VerificationCosts(db),start=new Date(Date.now()-1000),end=new Date(Date.now()+60000);
  await db.verificationUnitPrice.create({data:{provider:'DOJAH',checkType:'ID_DOCUMENT',currency:'USD',costMinor:7n,effectiveFrom:start}});
  const budget=await db.verificationBudget.create({data:{environment:'SANDBOX',provider:'DOJAH',currency:'USD',startsAt:start,endsAt:end,limitMinor:10n}});
  const results=await Promise.allSettled([costs.reserve(randomUUID(),'DOJAH','ID_DOCUMENT'),costs.reserve(randomUUID(),'DOJAH','ID_DOCUMENT')]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  await db.verificationBudget.update({where:{id:budget.id},data:{endsAt:new Date()}});
});
test('confirmed under-18 identity result blocks access and cannot be lifted by ordinary review',async()=>{
  const member=randomUUID(),reference=randomUUID();await trust.consent(member,'ID_VERIFICATION','qa-v1');
  const check=await db.verificationCheck.create({data:{memberId:member,requestKey:randomUUID(),tier:'IDENTITY',checkType:'ID_DOCUMENT',provider:'DOJAH',providerReference:reference,outcome:'IN_PROGRESS',country:'NG',documentType:'NIN'}});
  const identity=new IdentityVerification(db,{}, {}, {});
  await identity.decide(check.id,{reference,state:'FAILED',adult:false});
  expect(await trust.access(member)).toEqual({allowed:false});
  const review=await db.trustReviewCase.findFirst({where:{checkId:check.id}});
  await expect(trust.review(randomUUID(),review.id,'LIFT')).rejects.toThrow('age restriction');
});
test('same identity digest cannot verify two accounts',async()=>{
  const identity=new IdentityVerification(db,{}, {}, {}),number=String(Date.now()).slice(-11);
  const outcomes=[];
  for(let i=0;i<2;i++){
    const member=randomUUID(),reference=randomUUID();await trust.consent(member,'ID_VERIFICATION','qa-v1');
    const check=await db.verificationCheck.create({data:{memberId:member,requestKey:randomUUID(),tier:'IDENTITY',checkType:'ID_DOCUMENT',provider:'DOJAH',providerReference:reference,outcome:'IN_PROGRESS',country:'NG',documentType:'NIN'}});
    await identity.decide(check.id,{reference,state:'PASSED',adult:true},number);
    outcomes.push((await db.verificationCheck.findUnique({where:{id:check.id}})).outcome);
  }expect(outcomes).toEqual(['PASSED','NEEDS_REVIEW']);
});
test('blocks apply in both directions; reports alone do not hide a member',async()=>{
  const a=randomUUID(),b=randomUUID();await trust.report(a,b,'SCAM');expect(await trust.access(b,a)).toEqual({allowed:true});
  await trust.block(a,b);expect(await trust.access(a,b)).toEqual({allowed:false});expect(await trust.access(b,a)).toEqual({allowed:false});
});
test('risk categories are capped and expired evidence is ignored',async()=>{
  const member=randomUUID();for(const [score,expired] of [[50,false],[50,false],[100,true]])await db.trustRiskSignal.create({data:{memberId:member,kind:'DUPLICATE_FACE',sourceEventId:randomUUID(),score,policyVersion:'v1',observedAt:new Date(Date.now()-10000),expiresAt:new Date(Date.now()+(expired?-1000:60000))}});
  expect(await trust.risk(member)).toMatchObject({score:50,band:'MEDIUM'});
});
test.each([['2008-12-06',true],['2008-12-07',false],['2010-02-30',undefined],['not-a-date',undefined]])('strict verified DOB handles %s', (date,expected)=>expect(adultOn(date,new Date('2026-12-06T12:00:00Z'))).toBe(expected));

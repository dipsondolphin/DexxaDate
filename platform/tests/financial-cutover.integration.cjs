require('reflect-metadata');
const {PrismaClient}=require('@prisma/client');
const {randomUUID,randomBytes,createHmac}=require('node:crypto');
const {FinancialCutover,blockOverlappingGrant}=require('../dist/financial-cutover');
const {ProviderCleanup}=require('../dist/provider-cleanup');
const {PlatformPrivacy}=require('../dist/privacy');
const {IdentityVerification}=require('../dist/identity-verification');
const {PaystackAdapter}=require('../dist/paystack');
const {PaddleAdapter}=require('../dist/paddle');
const {LegacyMigration}=require('../dist/legacy-migration');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable PostgreSQL required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.BILLING_ENVIRONMENT='SANDBOX';
process.env.TRUST_ENVIRONMENT='SANDBOX';
const db=new PrismaClient(),cutover=new FinancialCutover(db),privacy=new PlatformPrivacy(db);
const now=()=>new Date().toISOString();
const enable=enabled=>db.platformFeature.update({where:{key:'legacy_financial_cutover'},data:{enabled}});
afterEach(async()=>{await enable(false);});
afterAll(async()=>db.$disconnect());

test('the cutover refuses missing reconciliation receipts and hides staged benefits while the switch is off',async()=>{
 const member=randomUUID(),manifest={version:1,batchId:randomUUID(),memberships:[{memberId:member,plan:'gold',status:'active',expiresAt:new Date(Date.now()+86400000).toISOString()}],credits:[]};
 await expect(cutover.switch(manifest,true,true)).rejects.toThrow('import receipt');
 await new LegacyMigration(db).run(manifest,true);
 await expect(cutover.membership(member)).rejects.toThrow('not active');
 await enable(true);
 await expect(cutover.membership(member)).resolves.toMatchObject({plan:'gold',legacy:true});
 await expect(db.$transaction(tx=>blockOverlappingGrant(tx,member))).rejects.toThrow('existing paid membership');
 await expect(new LegacyMigration(db).run({...manifest,batchId:randomUUID()},true)).rejects.toThrow('import is closed');
 expect((await cutover.switch(manifest,false,false)).applied).toBe(false);
 expect((await cutover.status()).active).toBe(true);
});

test('authoritative points preserve holds, replay and reversals under concurrent delivery and isolate members',async()=>{
 await enable(true);const member=randomUUID(),award={sourceId:randomUUID(),recordedAt:now()};
 const held={award,revision:2,held:true};
 await Promise.all([cutover.updatePoints(member,held),cutover.updatePoints(member,held)]);
 await cutover.updatePoints(member,{award,revision:1,held:false});
 expect(await cutover.points(member)).toMatchObject({balance:100,availableBalance:0});
 await cutover.updatePoints(member,{award,revision:3,held:false});
 expect(await cutover.points(member)).toMatchObject({balance:100,availableBalance:100});
 const reversal={sourceId:randomUUID(),recordedAt:now()};
 await cutover.updatePoints(member,{award,reversal,revision:4,held:false});
 const history=await cutover.points(member,undefined,1);expect(history.balance).toBe(0);expect(history.items).toHaveLength(1);
 expect((await cutover.points(member,history.nextCursor,1)).items).toHaveLength(1);
 await expect(cutover.points(randomUUID(),history.nextCursor,1)).rejects.toThrow('Unknown credit history cursor');
 await expect(cutover.updatePoints(randomUUID(),held)).rejects.toThrow('owner mismatch');
 await privacy.erase(member,randomUUID());
 expect(await cutover.updatePoints(member,held)).toEqual({erased:true});
});

test('matched, signed Sumsub deletion completes cleanup and never interprets deactivation as erasure',async()=>{
 const memberId=randomUUID(),providerReference='qa-applicant-'+randomUUID();
 const check=await db.verificationCheck.create({data:{memberId,requestKey:randomUUID(),tier:'IDENTITY',checkType:'ID_DOCUMENT',provider:'SUMSUB',providerReference,outcome:'PASSED'}});
 await db.memberVerification.create({data:{memberId,tier:'IDENTITY',outcome:'PASSED'}});
 const cleanup=new ProviderCleanup(db),identity=new IdentityVerification(db,{provider:()=>({})},{},{},cleanup);
 const key=randomBytes(32).toString('hex');process.env.SUMSUB_WEBHOOK_SECRET=key;
 const signed=async(type,reference=providerReference,signing=key)=>{
  const raw=Buffer.from(JSON.stringify({type,applicantId:reference,externalUserId:check.id,testMode:true}));
  return identity.sumsubWebhook(raw,createHmac('sha256',signing).update(raw).digest('hex'),'HMAC_SHA256_HEX');
 };
 expect((await privacy.ready(memberId)).reason).toBe('provider_cleanup_required');
 await signed('applicantDeactivated');expect((await privacy.ready(memberId)).ready).toBe(false);
 await expect(signed('applicantDeleted','other-applicant')).rejects.toThrow();
 await expect(signed('applicantDeleted',providerReference,'wrong-secret')).rejects.toThrow();
 await signed('applicantDeleted');await signed('applicantDeleted');
 expect(await db.identityCleanupReceipt.count({where:{checkId:check.id}})).toBe(1);
 expect((await db.memberVerification.findFirst({where:{memberId}})).outcome).toBe('REVOKED');
 expect((await privacy.ready(memberId)).ready).toBe(true);
 await privacy.erase(memberId,randomUUID());
 await signed('applicantDeleted');
});

test('billing cleanup waits for proof and a retry observes a provider cancellation before calling it again',async()=>{
 const memberId=randomUUID(),sku='privacy_cutover_'+randomUUID();
 await db.product.create({data:{sku,kind:'SUBSCRIPTION',intervalMonths:1}});
 const ent=await db.entitlement.create({data:{memberId,sku,environment:'SANDBOX',source:'STRIPE',subscriptionReference:'sub_qa',customerCode:'cus_qa',autoRenews:true}});
 let stopped=false,confirmed=false,calls=0;
 const vendor={managedSubscription:async()=>({id:'sub_qa',customerCode:'cus_qa',environment:'SANDBOX',autoRenews:!confirmed}),cancelSubscription:async()=>{stopped=true;calls++;}};
 const cleanup=new ProviderCleanup(db,{get:()=>vendor});
 await expect(cleanup.billing(memberId)).rejects.toThrow('financial_reconciliation_required');
 expect(stopped).toBe(true);expect((await db.entitlement.findUnique({where:{id:ent.id}})).autoRenews).toBe(true);
 confirmed=true;expect(await cleanup.billing(memberId)).toBe(true);expect(calls).toBe(1);
 expect(await cleanup.billing(memberId)).toBe(false);
 expect((await privacy.ready(memberId)).ready).toBe(true);
});

test('Paystack authorization deactivation confirms the exact code and inactive state',async()=>{
 const reads=[],secretKey='sk_test_'+'fictionalCredential'.repeat(3);let active=true;
 const adapter=new PaystackAdapter({environment:'SANDBOX',apiOrigin:'https://api.paystack.co',callbackUrl:'https://example.test/return',checkoutOrigin:'https://checkout.paystack.com',secretKey},async(url,init)=>{
  reads.push([new URL(url).pathname,init.method]);
  if(init.method==='POST'){expect(JSON.parse(init.body)).toEqual({authorization_code:'AUTH_fixture'});active=false;return Response.json({status:true});}
  return Response.json({status:true,data:{authorization_code:'AUTH_fixture',active}});
 });
 await adapter.deactivateAuthorization('AUTH_fixture');
 await adapter.deactivateAuthorization('AUTH_fixture');
 expect(reads.map(x=>x[1])).toEqual(['GET','POST','GET','GET']);
});

test('Paddle cleanup distinguishes scheduled pause from canceled renewal',async()=>{
 const fetcher=global.fetch,reference='sub_'+'a'.repeat(26),customer='ctm_'+'a'.repeat(26);
 process.env.PADDLE_API_ORIGIN='https://sandbox-api.paddle.com';process.env.PADDLE_SECRET_KEY='fictional-paddle-key';
 let action='pause';global.fetch=async()=>Response.json({data:{id:reference,customer_id:customer,status:'active',scheduled_change:{action}}});
 try{
  const adapter=new PaddleAdapter();expect(await adapter.renewalStopped(reference,customer)).toBe(false);
  action='cancel';expect(await adapter.renewalStopped(reference,customer)).toBe(true);
  await expect(adapter.renewalStopped(reference,'ctm_'+'b'.repeat(26))).rejects.toThrow('owner mismatch');
 }finally{global.fetch=fetcher;}
});

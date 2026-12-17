require('reflect-metadata');
const {PrismaClient}=require('@prisma/client');
const {randomUUID,randomBytes,createHmac,createDecipheriv,createHash}=require('node:crypto');
const {gunzipSync}=require('node:zlib');
const {createServer}=require('node:http');
const {Module}=require('@nestjs/common');
const {NestFactory}=require('@nestjs/core');
const {PlatformPrivacy}=require('../dist/privacy');
const {PrivacyController,PrivacyAuthority}=require('../dist/privacy.controller');
const {LegacyMigration}=require('../dist/legacy-migration');
const {TrustService}=require('../dist/trust-service');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.TRUST_ENVIRONMENT='SANDBOX';
const db=new PrismaClient(),privacy=new PlatformPrivacy(db),migration=new LegacyMigration(db);
const secret=randomBytes(48).toString('hex');process.env.TOKEN_SECRET=secret;
let app,url,authority,permit;
const sign=data=>{const b=Buffer.from(JSON.stringify({...data,exp:Math.floor(Date.now()/1000)+60})).toString('base64url');return 'Bearer '+b+'.'+createHmac('sha256',secret).update(b).digest('base64url');};
const member=randomUUID(),other=randomUUID();
beforeAll(async()=>{
 authority=createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;const value=JSON.parse(raw);res.setHeader('Content-Type','application/json');res.statusCode=permit&&value.job===permit.job&&value.account===permit.account&&value.lease===permit.lease&&value.service==='platform'?200:403;res.end(JSON.stringify({expiresAt:permit?.expiresAt,authorized:permit?.authorized??true}));});
 await new Promise(ok=>authority.listen(0,'127.0.0.1',ok));process.env.PRICING_SESSION_URL='http://127.0.0.1:'+authority.address().port+'/internal/session';
 class Harness{};Module({controllers:[PrivacyController],providers:[{provide:PlatformPrivacy,useValue:privacy},PrivacyAuthority]})(Harness);
 app=await NestFactory.create(Harness,{logger:false});await app.listen(0,'127.0.0.1');url=await app.getUrl();
});
afterAll(async()=>{await app?.close();await new Promise(ok=>authority.close(ok));await db.$disconnect();});
const request=(path,token,body)=>fetch(url+'/internal/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
const consent=(id)=>({memberId:id,purpose:'ID_VERIFICATION',noticeVersion:'fixture-v1',grantedAt:new Date(Date.now()-1000),withdrawnAt:new Date()});
test('internal exports reject anonymous/member tokens and exclude other people and secret fields',async()=>{
 await db.consentReceipt.create({data:consent(member)});await db.consentReceipt.create({data:consent(other)});
 expect((await request('privacy-export')).status).toBe(401);expect((await request('privacy-export',sign({sub:member,scope:'member',account:member}))).status).toBe(401);
 const r=await request('privacy-export',sign({sub:'privacy-service',scope:'privacy-export',account:member}));expect(r.status).toBe(200);const text=await r.text();expect(text).not.toContain(other);expect(text).not.toMatch(/proof_digest|target_digest|token_cipher|encrypted_token/);
});
test('encrypted snapshots page beyond 1000 records, remain immutable and bind account/key/expiry',async()=>{
 const owner=randomUUID(),job=randomUUID(),key=randomBytes(32).toString('hex'),expires=Date.now()+3600000;
 await db.consentReceipt.createMany({data:Array.from({length:1205},()=>consent(owner))});
 const one=await privacy.snapshot(owner,job,key,0,expires);expect(one.summary.records).toBe(1205);expect(one.summary.pages).toBeGreaterThan(10);
 const bytes=Buffer.from(one.page.payload,'base64'),d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),bytes.subarray(0,12));d.setAAD(Buffer.from(`solace-export-v2|${job}|platform|0`));d.setAuthTag(bytes.subarray(-16));const raw=gunzipSync(Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]));
 expect(createHash('sha256').update(raw).digest('hex')).toBe(one.page.hash);expect(raw.toString()).toContain('"dataset":"accountData"');
 await db.consentReceipt.create({data:consent(owner)});expect((await privacy.snapshot(owner,job,key,0,expires)).page.payload).toBe(one.page.payload);
 await expect(privacy.snapshot(other,job,key,0,expires)).rejects.toThrow();await expect(privacy.snapshot(owner,job,randomBytes(32).toString('hex'),0,expires)).rejects.toThrow();
 await expect(privacy.snapshot(owner,job,key,0,Date.now()-1)).rejects.toThrow();
});
test('HTTP snapshot and erasure require a current account/job/lease permit',async()=>{
 const job=randomUUID(),lease=randomUUID();permit={account:member,job,lease,expiresAt:Date.now()+3600000};
 const token=sign({sub:'export-coordinator',scope:'export-snapshot',account:member,job,lease});
 expect((await request('privacy-export/snapshot',token,{key:randomBytes(32).toString('hex'),page:0})).status).toBe(201);
 const bad=sign({sub:'privacy-coordinator',scope:'privacy-erasure',account:member,job,lease:'wrong'});expect((await request('privacy-erasure/erase',bad,{})).status).toBe(503);
 const subject=randomUUID();permit={account:subject,job:randomUUID(),lease:randomUUID(),authorized:false};
 const valid=sign({sub:'privacy-coordinator',scope:'privacy-erasure',account:subject,job:permit.job,lease:permit.lease});
 expect((await request('privacy-erasure/erase',valid,{})).status).toBe(503);expect(await db.privacyErasureFence.count({where:{memberId:subject}})).toBe(0);
 permit.authorized=true;expect((await request('privacy-erasure/erase',valid,{})).status).toBe(201);expect(await db.privacyErasureFence.count({where:{memberId:subject}})).toBe(1);
});
test('vendor documents and unfinished billing block erasure; biometric cleanup is scheduled first',async()=>{
 const owner=randomUUID();await db.verificationCheck.create({data:{memberId:owner,requestKey:randomUUID(),tier:'IDENTITY',checkType:'ID_DOCUMENT',provider:'SUMSUB',providerReference:'fictional-provider-ref',outcome:'PASSED'}});
 expect((await privacy.ready(owner)).reason).toBe('provider_cleanup_required');await expect(privacy.erase(owner,randomUUID())).rejects.toThrow();
 const photos=randomUUID(),check=await db.verificationCheck.create({data:{memberId:photos,requestKey:randomUUID(),tier:'PHOTO',checkType:'PHOTO_LIVENESS',provider:'REKOGNITION',outcome:'PASSED'}});
 await db.verificationResource.create({data:{checkId:check.id,kind:'LIVENESS_OBJECT',resourceKey:'fictional/'+randomUUID(),purgeAfter:new Date(Date.now()+86400000)}});
 expect((await privacy.ready(photos)).reason).toBe('platform_cleanup_pending');
 const financial=randomUUID();await db.billingAuthorization.create({data:{memberId:financial,environment:'SANDBOX',source:'WEB_PAYSTACK',encryptedToken:Buffer.from('fictional-only'),keyVersion:'v1',consentedAt:new Date()}});
 expect((await privacy.ready(financial)).reason).toBe('financial_reconciliation_required');
});
const manifest=()=>{const owner=randomUUID(),award=randomUUID();return {version:1,batchId:randomUUID(),memberships:[{memberId:owner,plan:'gold',status:'active',expiresAt:'2027-01-01T00:00:00.000Z'}],credits:[{sourceId:award,memberId:owner,amount:100,reason:'referral-profile-80',recordedAt:'2026-12-17T00:00:00.000Z',reversalOf:null,held:true},{sourceId:randomUUID(),memberId:owner,amount:-100,reason:'referral-reversed',recordedAt:'2026-12-17T00:00:01.000Z',reversalOf:award,held:true}]};};
test('migration dry-run writes nothing; import/retry/cross-batch reconciliation never duplicates points or paid authority',async()=>{
 const data=manifest(),owner=data.memberships[0].memberId;expect((await migration.run(data)).applied).toBe(false);expect(await db.legacyMembershipGrant.count({where:{memberId:owner}})).toBe(0);
 const result=await migration.run(data,true);expect(result.points).toBe('0');expect(result.authorityChanged).toBe(false);expect((await migration.run(data,true)).replayed).toBe(true);
 const repeat=await migration.run({...data,batchId:randomUUID()},true);expect(repeat.addedCredits).toBe(0);expect(repeat.addedMemberships).toBe(0);
 expect(await db.creditLedger.count({where:{memberId:owner}})).toBe(0);expect(await db.entitlement.count({where:{memberId:owner}})).toBe(0);
 expect((await privacy.export(owner)).datasets.accountData.some(x=>x.table==='importedReferralPoints'&&x.held)).toBe(true);
});
test('changed batches, changed source records and invalid reversals fail atomically',async()=>{
 const data=manifest();await migration.run(data,true);const changed=structuredClone(data);changed.memberships[0].plan='elite';await expect(migration.run(changed,true)).rejects.toThrow();
 changed.batchId=randomUUID();await expect(migration.run(changed,true)).rejects.toThrow();
 const bad=manifest();bad.credits[1].memberId=randomUUID();await expect(migration.run(bad,true)).rejects.toThrow();expect(await db.legacyMigrationReceipt.count({where:{batchId:bad.batchId}})).toBe(0);
});
test('erasure unlinks immutable financial/audit history, deletes snapshots/imported benefits and fences late writes/reimports',async()=>{
 const data=manifest(),owner=data.memberships[0].memberId,job=randomUUID();await migration.run(data,true);
 await db.consentReceipt.create({data:consent(owner)});await db.creditLedger.create({data:{memberId:owner,environment:'SANDBOX',creditKind:'BOOST',delta:2n,reason:'QA',effectKey:randomUUID()}});
 await db.accessAudit.create({data:{actorId:owner,action:'fixture',targetType:'member',targetId:owner,requestId:randomUUID()}});
 await privacy.snapshot(owner,randomUUID(),randomBytes(32).toString('hex'),0,Date.now()+3600000);
 const receipt=await privacy.erase(owner,job);expect(receipt.erased).toBe(true);expect((await privacy.erase(owner,job)).replayed).toBe(true);await expect(privacy.erase(owner,randomUUID())).rejects.toThrow();
 expect(await db.privacySnapshot.count({where:{memberId:owner}})).toBe(0);expect(await db.legacyMembershipGrant.count({where:{memberId:owner}})).toBe(0);expect(await db.legacyReferralCredit.count({where:{memberId:owner}})).toBe(0);
 expect(await db.creditLedger.count({where:{memberId:owner}})).toBe(0);expect(await db.accessAudit.count({where:{OR:[{actorId:owner},{targetId:owner}]}})).toBe(0);
 await expect(db.consentReceipt.create({data:consent(owner)})).rejects.toThrow('erased_account_write_denied');
 await expect(db.creditLedger.create({data:{memberId:owner,environment:'SANDBOX',creditKind:'BOOST',delta:2n,reason:'QA',effectKey:randomUUID()}})).rejects.toThrow('erased_account_write_denied');
 await expect(migration.run({...data,batchId:randomUUID()},true)).rejects.toThrow('erased');await expect(privacy.export(owner)).rejects.toThrow();
});
test('financial history remains append-only outside the scoped erasure transaction',async()=>{
 const owner=randomUUID(),row=await db.creditLedger.create({data:{memberId:owner,environment:'SANDBOX',creditKind:'BOOST',delta:1n,reason:'QA',effectKey:randomUUID()}});
 await expect(db.creditLedger.update({where:{id:row.id},data:{delta:999n}})).rejects.toThrow('append-only');await expect(db.creditLedger.delete({where:{id:row.id}})).rejects.toThrow('append-only');
});
test('concurrent imports reconcile once and cannot create two reversals for one award',async()=>{
 const data=manifest();const results=await Promise.all([migration.run(data,true),migration.run(data,true)]);expect(results.filter(x=>x.replayed)).toHaveLength(1);
 expect(await db.legacyReferralCredit.count({where:{memberId:data.memberships[0].memberId}})).toBe(2);
 const altered=structuredClone(data);altered.batchId=randomUUID();altered.credits[1].sourceId=randomUUID();await expect(migration.run(altered,true)).rejects.toThrow();
 expect(await db.legacyMigrationReceipt.count({where:{batchId:altered.batchId}})).toBe(0);
});
test('recovery detects missing receipts and resurrected data; completed erasure satisfies the overlay',async()=>{
 const owner=randomUUID(),job=randomUUID();await db.consentReceipt.create({data:consent(owner)});expect(await privacy.recoveryCheck(owner,job)).toBe(false);
 await privacy.erase(owner,job);expect(await privacy.recoveryCheck(owner,job)).toBe(true);
 const trust=new TrustService(db);expect((await trust.access(owner)).allowed).toBe(false);expect((await trust.visible(randomUUID(),[owner])).ids).toEqual([]);
 await expect(db.privacyErasureFence.delete({where:{memberId:owner}})).rejects.toThrow('append-only');
 const inconsistent=randomUUID(),otherJob=randomUUID();await db.consentReceipt.create({data:consent(inconsistent)});
 await db.privacyErasureFence.create({data:{memberId:inconsistent,jobId:otherJob}});expect(await privacy.recoveryCheck(inconsistent,otherJob)).toBe(false);
});
test('all UUID ownership columns have database write fences and orphaned verification callbacks are rejected',async()=>{
 const missing=await db.$queryRawUnsafe("SELECT DISTINCT c.table_name FROM information_schema.columns c WHERE c.table_schema='public' AND c.column_name IN ('member_id','actor_id','reporter_id','blocker_id','blocked_id','granted_by','created_by','assigned_to','reviewed_by') AND c.table_name<>'platform_erasure_fences' AND NOT EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid WHERE r.relname=c.table_name AND t.tgname='privacy_write_fence')");expect(missing).toEqual([]);
 await expect(db.trustProviderWebhook.create({data:{provider:'SUMSUB',digest:randomBytes(32).toString('hex'),checkId:randomUUID(),evidence:{}}})).rejects.toThrow('verification_owner_unavailable');
});
test('real financial rows retain amounts while billing email, checkout links and revoked tokens are removed',async()=>{
 process.env.BILLING_ENCRYPTION_KEY=randomBytes(32).toString('hex');const {seal}=require('../dist/billing-crypto');
 const owner=randomUUID(),sku='privacy_'+randomUUID(),job=randomUUID();
 await db.product.create({data:{sku,kind:'SUBSCRIPTION',intervalMonths:1}});
 const price=await db.priceCatalog.create({data:{sku,channel:'WEB',country:'US',currency:'USD',amountMinor:100n,effectiveFrom:new Date('2026-01-01')}});
 const authorization=await db.billingAuthorization.create({data:{memberId:owner,environment:'SANDBOX',source:'WEB_PAYSTACK',encryptedToken:seal('fictional authorization'),keyVersion:'v1',consentedAt:new Date('2026-01-01'),revokedAt:new Date()}});
 const virtual=await db.virtualAccount.create({data:{memberId:owner,environment:'SANDBOX',source:'WEB_PAYSTACK',providerRef:randomUUID(),encryptedDetail:seal('fictional bank detail'),keyVersion:'v1',disabledAt:new Date()}});
 const entitlement=await db.entitlement.create({data:{memberId:owner,sku,environment:'SANDBOX',source:'WEB_PAYSTACK',state:'EXPIRED',autoRenews:false,authorizationId:authorization.id,customerCode:'fictional-customer',subscriptionReference:randomUUID()}});
 const order=await db.paymentOrder.create({data:{memberId:owner,environment:'SANDBOX',requestKey:randomUUID(),priceId:price.id,entitlementId:entitlement.id,amountMinor:100n,currency:'USD',status:'PAID',emailCipher:seal('qa-billing@example.test')}});
 const attempt=await db.paymentAttempt.create({data:{orderId:order.id,environment:'SANDBOX',source:'WEB_PAYSTACK',providerReference:randomUUID(),idempotencyKey:randomUUID(),state:'SUCCEEDED',checkoutCipher:seal('https://fictional.example.test/checkout')}});
 expect((await privacy.export(owner)).datasets.accountData.find(x=>x.table==='orders').billingEmail).toBe('qa-billing@example.test');
 await privacy.erase(owner,job);
 const retained=await db.paymentOrder.findUniqueOrThrow({where:{id:order.id}});expect(retained.amountMinor).toBe(100n);expect(retained.memberId).not.toBe(owner);expect(retained.emailCipher).toBeNull();
 expect((await db.paymentAttempt.findUniqueOrThrow({where:{id:attempt.id}})).checkoutCipher).toBeNull();
 expect((await db.billingAuthorization.findUniqueOrThrow({where:{id:authorization.id}})).encryptedToken).toHaveLength(0);
 expect((await db.virtualAccount.findUniqueOrThrow({where:{id:virtual.id}})).encryptedDetail).toHaveLength(0);
 const e=await db.entitlement.findUniqueOrThrow({where:{id:entitlement.id}});expect(e.state).toBe('REVOKED');expect(e.customerCode).toBeNull();expect(e.subscriptionReference).toBeNull();expect(await privacy.recoveryCheck(owner,job)).toBe(true);
});

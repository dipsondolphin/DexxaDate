const {randomBytes,randomUUID,createHmac,createHash,createDecipheriv}=require('node:crypto');
const {gunzipSync}=require('node:zlib');
const {PrismaClient}=require('@prisma/client');
const {createServer}=require('node:http');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.TOKEN_SECRET=randomBytes(48).toString('hex');
const db=new PrismaClient(),secret=process.env.TOKEN_SECRET;
const sign=(data,key=secret)=>{const body=Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+60,...data})).toString('base64url');return body+'.'+createHmac('sha256',key).update(body).digest('base64url');};
const verify=token=>{const [body,sig]=String(token).replace(/^Bearer /,'').split('.');if(createHmac('sha256',secret).update(body).digest('base64url')!==sig)return null;return JSON.parse(Buffer.from(body,'base64url').toString());};
let app,url,authority,permits={exports:true,erasure:true},expiresAt=Date.now()+3600000;const seen=[];
beforeAll(async()=>{
 authority=createServer((req,res)=>{let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{
  const claims=verify(req.headers.authorization),body=JSON.parse(raw||'{}');seen.push({path:req.url,claims,body});res.setHeader('Content-Type','application/json');
  const valid=claims?.sub==='platform-service'&&body.service==='platform';
  if(req.url==='/internal/exports/permit'&&valid&&claims.scope==='export-participant'&&permits.exports)return res.end(JSON.stringify({expiresAt}));
  if(req.url==='/internal/privacy/permit'&&valid&&claims.scope==='erasure-participant'&&permits.erasure)return res.end(JSON.stringify({authorized:true}));
  res.statusCode=403;res.end('{"error":"No current permit"}');});});
 await new Promise(r=>authority.listen(0,'127.0.0.1',r));
 process.env.PRIVACY_AUTH_URL='http://127.0.0.1:'+authority.address().port;
 process.env.PRICING_SESSION_URL='http://127.0.0.1:'+authority.address().port+'/internal/session';
 app=await require('../dist/main').createApp();await app.listen(0,'127.0.0.1');url=await app.getUrl();
});
afterAll(async()=>{await app?.close();await db.$disconnect();await new Promise(r=>authority?.close(r));});
const call=(path,token,body)=>fetch(url+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
async function price(){
 const row=(await db.$queryRaw`SELECT id FROM price_catalog WHERE sku='boost_1' AND channel='WEB' AND country='ZY' AND currency='USD' LIMIT 1`)[0];if(row)return row.id;
 const id=randomUUID();await db.$executeRaw`INSERT INTO price_catalog(id,sku,channel,country,currency,amount_minor,effective_from) VALUES(${id}::uuid,'boost_1','WEB','ZY','USD',100,'2200-01-01')`;return id;
}
async function member(){
 const id=randomUUID(),other=randomUUID(),priceId=await price(),orderId=randomUUID(),entitlementId=randomUUID(),checkId=randomUUID(),authorizationId=randomUUID();
 await db.billingAuthorization.create({data:{id:authorizationId,memberId:id,environment:'SANDBOX',source:'WEB_PAYSTACK',encryptedToken:Buffer.from('fictional-sealed-token'),keyVersion:'qa',consentedAt:new Date()}});
 await db.entitlement.create({data:{id:entitlementId,memberId:id,sku:'premium_monthly',environment:'SANDBOX',source:'WEB_PAYSTACK',state:'ACTIVE',autoRenews:true,customerCode:'CUS_fictional',authorizationId,
  periodStart:new Date(Date.now()-86400000),periodEnd:new Date(Date.now()+86400000*29)}});
 await db.$executeRaw`INSERT INTO payment_orders(id,member_id,environment,request_key,price_id,amount_minor,currency,status,email_cipher) VALUES(${orderId}::uuid,${id}::uuid,'SANDBOX','qa-order',${priceId}::uuid,100,'USD','PAID',${Buffer.from('sealed-email')})`;
 await db.$executeRaw`INSERT INTO credit_ledger(id,member_id,environment,credit_kind,delta,reason,effect_key) VALUES(gen_random_uuid(),${id}::uuid,'SANDBOX','BOOST',1,'purchase',${'order:'+orderId})`;
 await db.consentReceipt.create({data:{memberId:id,purpose:'BIOMETRIC_VERIFICATION',noticeVersion:'qa'}});
 await db.contactChallenge.create({data:{memberId:id,channel:'SMS',provider:'TERMII',targetDigest:randomBytes(32),proofDigest:randomBytes(32),keyVersion:'qa',maxAttempts:5,expiresAt:new Date(Date.now()+600000)}});
 await db.memberBlock.create({data:{blockerId:id,blockedId:other}});
 await db.staffRoleAssignment.create({data:{memberId:id,role:'SUPPORT',grantedBy:other}});
 await db.verificationCheck.create({data:{id:checkId,requestKey:randomUUID(),memberId:id,tier:'PHOTO',checkType:'PHOTO_LIVENESS',provider:'REKOGNITION',providerReference:'qa-'+checkId,country:'NG'}});
 await db.verificationResource.create({data:{checkId,kind:'LIVENESS_OBJECT',resourceKey:'qa/'+checkId,purgeAfter:new Date(Date.now()+86400000)}});
 await db.$executeRaw`INSERT INTO audit_log(actor_id,action,target_type,target_id,request_id) VALUES(${id}::uuid,'consent.granted','member',${id}::uuid,gen_random_uuid())`;
 return {id,other,orderId,entitlementId,checkId};
}
const open=(payload,key,aad)=>{const b=Buffer.from(payload,'base64'),d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),b.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(b.subarray(-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);};

test('internal privacy routes accept only signed, scoped, account-bound coordinator tokens',async()=>{
 const account=randomUUID();
 expect((await call('/internal/privacy-export')).status).toBe(403);
 expect((await call('/internal/privacy-export',sign({sub:'privacy-service',scope:'privacy-export',account},randomBytes(48).toString('hex')))).status).toBe(403);
 expect((await call('/internal/privacy-export',sign({sub:account}))).status).toBe(403);
 expect((await call('/internal/privacy-export',sign({sub:'privacy-service',scope:'privacy-export',account:'not-a-uuid'}))).status).toBe(403);
 expect((await call('/internal/privacy-export',sign({sub:'privacy-service',scope:'privacy-export',account,exp:Math.floor(Date.now()/1000)-1}))).status).toBe(403);
 expect((await call('/internal/privacy-erasure/check',sign({sub:'privacy-service',scope:'privacy-export',account}),{})).status).toBe(403);
 expect((await call('/internal/privacy-erasure/erase',sign({sub:'privacy-coordinator',scope:'privacy-erasure-check',account}),{})).status).toBe(403);
});

test('immediate and background exports return member-owned platform records without secrets',async()=>{
 const m=await member();
 const immediate=await call('/internal/privacy-export',sign({sub:'privacy-service',scope:'privacy-export',account:m.id}));expect(immediate.status).toBe(200);
 const body=await immediate.json();expect(body).toMatchObject({service:'platform',account:m.id,complete:true});
 expect(body.datasets.memberships[0]).toMatchObject({id:m.entitlementId,state:'ACTIVE',auto_renews:true});
 expect(body.datasets.paymentOrders[0]).toMatchObject({id:m.orderId,amount_minor:'100',currency:'USD',status:'PAID'});
 expect(body.datasets.credits[0]).toMatchObject({credit_kind:'BOOST',delta:'1'});
 expect(body.datasets.blocks).toEqual([expect.objectContaining({blocked_id:m.other})]);
 const text=JSON.stringify(body);for(const hidden of ['email_cipher','encrypted_token','target_digest','proof_digest','CUS_fictional','fictional-sealed-token','resource_key','qa-'+m.checkId])expect(text).not.toContain(hidden);
 const job=randomUUID(),lease='lease-'+randomUUID(),key=randomBytes(32).toString('hex'),token=sign({sub:'export-coordinator',scope:'export-snapshot',account:m.id,job,lease});
 permits.exports=false;expect((await call('/internal/privacy-export/snapshot',token,{key,page:0})).status).toBe(403);permits.exports=true;
 expect((await call('/internal/privacy-export/snapshot',token,{key:'short',page:0})).status).toBe(400);
 const first=await (await call('/internal/privacy-export/snapshot',token,{key,page:0})).json();
 expect(first.summary).toMatchObject({service:'platform',account:m.id,job,expiresAt,pages:1});
 expect(Object.keys(first.summary.datasets).length).toBe(20);
 const raw=gunzipSync(open(first.page.payload,key,`solace-export-v2|${job}|platform|0`));
 expect(createHash('sha256').update(raw).digest('hex')).toBe(first.page.hash);expect(raw.length).toBe(first.page.bytes);
 const lines=raw.toString().trimEnd().split('\n').map(l=>JSON.parse(l));expect(lines.length).toBe(first.summary.records);
 expect(lines.every(l=>l.type==='record'&&l.service==='platform')).toBe(true);
 const again=await (await call('/internal/privacy-export/snapshot',token,{key,page:0})).json();expect(again.summary).toEqual(first.summary);
 expect((await (await call('/internal/privacy-export/snapshot',token,{key,page:1})).json()).page).toBeNull();
 const permitCall=seen.find(s=>s.path==='/internal/exports/permit'&&s.body.job===job);expect(permitCall.body).toMatchObject({lease,account:m.id});
 const stranger=sign({sub:'export-coordinator',scope:'export-snapshot',account:randomUUID(),job,lease});
 expect((await call('/internal/privacy-export/snapshot',stranger,{key,page:0})).status).toBe(403);
});

test('erasure waits for billing, payments and open reviews, purges vendor media first, then fences the account',async()=>{
 const m=await member(),job=randomUUID(),lease='lease-'+randomUUID();
 const check=()=>call('/internal/privacy-erasure/check',sign({sub:'privacy-coordinator',scope:'privacy-erasure-check',account:m.id}),{}).then(r=>r.json());
 const erase=(j=job)=>call('/internal/privacy-erasure/erase',sign({sub:'privacy-coordinator',scope:'privacy-erasure',account:m.id,job:j,lease}),{});
 expect(await check()).toEqual({service:'platform',ready:false,reason:'active_subscription'});
 const blocked=await erase();expect(blocked.status).toBe(503);expect(await blocked.json()).toEqual({error:'vendor_cleanup_pending'});
 const resource=await db.verificationResource.findFirst({where:{checkId:m.checkId}});expect(resource.purgeAfter.getTime()).toBeLessThanOrEqual(Date.now());
 await db.verificationResource.update({where:{id:resource.id},data:{deletedAt:new Date()}});
 const subscription=await erase();expect(subscription.status).toBe(409);expect(await subscription.json()).toEqual({error:'active_subscription'});
 await db.entitlement.update({where:{id:m.entitlementId},data:{autoRenews:false}});
 const reviewCase=await db.trustReviewCase.create({data:{kind:'MEMBER_REPORT',memberId:m.id,reporterId:m.other,reasonCode:'qa'}});
 expect(await check()).toEqual({service:'platform',ready:false,reason:'unresolved_safety_cases'});
 await db.trustReviewCase.update({where:{id:reviewCase.id},data:{status:'CLOSED',closedAt:new Date()}});
 expect(await check()).toEqual({service:'platform',ready:true});
 permits.erasure=false;expect((await erase()).status).toBe(403);permits.erasure=true;
 const done=await erase();expect(done.status).toBe(200);const receipt=await done.json();
 const hash=createHash('sha256').update('solace-account-erasure-v1:'+m.id).digest('hex');
 expect(receipt).toMatchObject({service:'platform',job,accountHash:hash,erased:true,replayed:false});
 for(const table of ['consent_receipts','contact_challenges','billing_authorizations','member_verification','staff_role_assignments','entitlements','payment_orders','credit_ledger','verification_checks','visibility_restrictions'])
  expect((await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${table} WHERE member_id=$1::uuid`,m.id))[0].n).toBe(0);
 expect((await db.$queryRaw`SELECT count(*)::int AS n FROM member_blocks WHERE blocker_id=${m.id}::uuid OR blocked_id=${m.id}::uuid`)[0].n).toBe(0);
 expect((await db.$queryRaw`SELECT count(*)::int AS n FROM audit_log WHERE actor_id=${m.id}::uuid OR target_id=${m.id}::uuid`)[0].n).toBe(0);
 const order=(await db.$queryRaw`SELECT member_id::text,email_cipher FROM payment_orders WHERE id=${m.orderId}::uuid`)[0];expect(order).toEqual({member_id:job,email_cipher:null});
 expect((await db.entitlement.findUnique({where:{id:m.entitlementId}}))).toMatchObject({memberId:job,customerCode:null,authorizationId:null,autoRenews:false});
 expect((await db.$queryRaw`SELECT count(*)::int AS n FROM credit_ledger WHERE member_id=${job}::uuid`)[0].n).toBe(1);
 expect((await db.verificationCheck.findUnique({where:{id:m.checkId}}))).toMatchObject({memberId:job,providerReference:null,country:null});
 expect((await db.staffRoleAssignment.findFirst({where:{memberId:job}})).revokedAt).not.toBeNull();
 expect((await db.trustReviewCase.findUnique({where:{id:reviewCase.id}})).memberId).toBe(job);
 expect(await (await erase()).json()).toMatchObject({job,accountHash:hash,replayed:true});
 const conflict=await erase(randomUUID());expect(conflict.status).toBe(409);expect(await conflict.json()).toEqual({error:'participant_conflict'});
 await expect(db.consentReceipt.create({data:{memberId:m.id,purpose:'ID_VERIFICATION',noticeVersion:'late'}})).rejects.toThrow(/erased_account_write_denied/);
 await expect(db.$executeRaw`INSERT INTO credit_ledger(id,member_id,environment,credit_kind,delta,reason,effect_key) VALUES(gen_random_uuid(),${m.id}::uuid,'SANDBOX','BOOST',1,'late','late')`).rejects.toThrow(/erased_account_write_denied/);
 const exported=await (await call('/internal/privacy-export',sign({sub:'privacy-service',scope:'privacy-export',account:m.id}))).json();
 expect(Object.values(exported.datasets).every(rows=>rows.length===0)).toBe(true);
});

test('append-only credits and audit accept only an in-transaction erasure pseudonym',async()=>{
 const id=randomUUID(),pseudonym=randomUUID();
 await db.$executeRaw`INSERT INTO credit_ledger(id,member_id,environment,credit_kind,delta,reason,effect_key) VALUES(gen_random_uuid(),${id}::uuid,'SANDBOX','BOOST',1,'qa','qa')`;
 await expect(db.$executeRaw`UPDATE credit_ledger SET member_id=${pseudonym}::uuid WHERE member_id=${id}::uuid`).rejects.toThrow(/append-only/);
 await expect(db.$executeRaw`DELETE FROM credit_ledger WHERE member_id=${id}::uuid`).rejects.toThrow(/append-only/);
 await expect(db.$transaction(async tx=>{await tx.$queryRaw`SELECT set_config('solace.privacy_erasure','on',true),set_config('solace.privacy_pseudonym',${pseudonym},true)`;
  await tx.$executeRaw`UPDATE credit_ledger SET delta=5 WHERE member_id=${id}::uuid`;})).rejects.toThrow(/append-only/);
 await expect(db.$transaction(async tx=>{await tx.$queryRaw`SELECT set_config('solace.privacy_erasure','on',true),set_config('solace.privacy_pseudonym',${pseudonym},true)`;
  await tx.$executeRaw`UPDATE credit_ledger SET member_id=${randomUUID()}::uuid WHERE member_id=${id}::uuid`;})).rejects.toThrow(/pseudonym mismatch/);
 await db.$transaction(async tx=>{await tx.$queryRaw`SELECT set_config('solace.privacy_erasure','on',true),set_config('solace.privacy_pseudonym',${pseudonym},true)`;
  await tx.$executeRaw`UPDATE credit_ledger SET member_id=${pseudonym}::uuid WHERE member_id=${id}::uuid`;});
 expect((await db.$queryRaw`SELECT delta::int AS delta FROM credit_ledger WHERE member_id=${pseudonym}::uuid`)[0].delta).toBe(1);
 await expect(db.$executeRaw`UPDATE audit_log SET action='changed' WHERE actor_id IS NOT NULL`).rejects.toThrow(/append-only/);
});

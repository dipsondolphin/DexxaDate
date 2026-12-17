const {randomUUID,randomBytes}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.BILLING_ENVIRONMENT='SANDBOX';
process.env.BILLING_ENCRYPTION_KEY=randomBytes(32).toString('hex');
process.env.BILLING_REMINDERS_ENABLED='true';
const {BillingReminderDelivery}=require('../dist/billing-reminders');
const {BillingReminderController}=require('../dist/billing-reminders.controller');
const db=new PrismaClient();
const controller=new BillingReminderController(db);
let ent;
const owner=randomUUID();
const other=randomUUID();
const transport={member:jest.fn(async()=>({active:true,emailVerified:true,email:'confirmed@example.test'})),
 email:jest.fn(async()=> 'email-receipt'),push:jest.fn(async()=> 'push-receipt')};
const delivery=new BillingReminderDelivery(db,transport);
beforeAll(async()=>{
 ent=await db.entitlement.create({data:{sku:'premium_monthly',memberId:owner,environment:'SANDBOX',source:'WEB_PAYSTACK',state:'GRACE'}});
});
afterAll(async()=>{delivery.onModuleDestroy();await db.$disconnect()});
const make=(channel='EMAIL',extra={})=>db.billingReminder.create({data:{memberId:owner,entitlementId:ent.id,dueAt:new Date(0),channel,messageType:'PAYMENT_FAILED',effectKey:randomUUID(),...extra}});
beforeEach(()=>{transport.email.mockClear();transport.push.mockClear();transport.member.mockImplementation(async id=>({active:id===owner,emailVerified:true,email:'confirmed@example.test'}))});
test('concurrent workers claim once and persist an accepted receipt',async()=>{
 const row=await make();const second=new BillingReminderDelivery(db,transport);
 await Promise.all([delivery.tick(),second.tick()]);
 expect(transport.email.mock.calls.filter(call=>call[0]===row.id)).toHaveLength(1);
 const result=await db.billingReminder.findUniqueOrThrow({where:{id:row.id}});
 expect(result.deliveredAt).not.toBeNull();expect(result.providerReceipt).toBe('email-receipt');
 second.onModuleDestroy();
});
test('unverified accounts receive no email and provider failure never becomes accepted',async()=>{
 const row=await make();
 transport.member.mockResolvedValue({active:true,emailVerified:false,email:'unconfirmed@example.test'});
 await delivery.tick();expect(transport.email).not.toHaveBeenCalled();
 expect((await db.billingReminder.findUniqueOrThrow({where:{id:row.id}})).deliveredAt).toBeNull();
 transport.member.mockImplementation(async id=>({active:id===owner,emailVerified:true,email:'confirmed@example.test'}));
 transport.email.mockRejectedValueOnce(Error('timeout'));
 await db.billingReminder.update({where:{id:row.id},data:{dueAt:new Date(0)}});
 await delivery.tick();
 expect((await db.billingReminder.findUniqueOrThrow({where:{id:row.id}})).deliveredAt).toBeNull();
 await db.billingReminder.update({where:{id:row.id},data:{cancelledAt:new Date()}});
});
test('expired reminders and inactive members are cancelled without sending',async()=>{
 const expired=await make('EMAIL',{createdAt:new Date(Date.now()-86400000)});
 await delivery.tick();
 expect((await db.billingReminder.findUniqueOrThrow({where:{id:expired.id}})).cancelledAt).not.toBeNull();
 const inactive=await make();
 transport.member.mockResolvedValue({active:false,emailVerified:true,email:'confirmed@example.test'});
 await delivery.tick();
 expect((await db.billingReminder.findUniqueOrThrow({where:{id:inactive.id}})).cancelledAt).not.toBeNull();
 expect(transport.email).not.toHaveBeenCalled();
});
test('push device consent, ownership, revocation and encrypted token storage are enforced',async()=>{
 const token='fcm-'+randomBytes(32).toString('hex');
 await expect(controller.device({actorId:owner},{token,consent:false})).rejects.toMatchObject({status:400});
 const registered=await controller.device({actorId:owner},{token,consent:true});
 const stored=await db.billingPushDevice.findUniqueOrThrow({where:{id:registered.id}});
 expect(Buffer.from(stored.tokenCipher).includes(Buffer.from(token))).toBe(false);
 await expect(controller.device({actorId:other},{token,consent:true})).rejects.toMatchObject({status:409});
 const row=await make('PUSH');
 await delivery.tick();
 expect(transport.push).toHaveBeenCalledWith(row.id,token,expect.any(Object));
 await expect(controller.revoke({actorId:other},registered.id)).rejects.toMatchObject({status:404});
 await controller.revoke({actorId:owner},registered.id);
 transport.push.mockClear();await make('PUSH');await delivery.tick();expect(transport.push).not.toHaveBeenCalled();
 const list=await controller.list({actorId:other});expect(list).toEqual([]);
});
test('recovery suppresses an obsolete failed payment message',async()=>{
 const row=await make();await db.entitlement.update({where:{id:ent.id},data:{state:'ACTIVE'}});
 await delivery.tick();expect(transport.email).not.toHaveBeenCalled();
 expect((await db.billingReminder.findUniqueOrThrow({where:{id:row.id}})).cancelledAt).not.toBeNull();
});

const {PrismaClient}=require('@prisma/client');
const {randomUUID,randomBytes}=require('node:crypto');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;process.env.BILLING_ENVIRONMENT='SANDBOX';process.env.BILLING_ENCRYPTION_KEY=randomBytes(32).toString('hex');
const {CheckoutService}=require('../dist/checkout.service');const {BillingEventsService}=require('../dist/billing-events.service');
const db=new PrismaClient();afterAll(()=>db.$disconnect());
describe.each(['STRIPE','PADDLE'])('%s shared entitlements',source=>{
 const member=randomUUID(),sku='managed_'+randomUUID(),plan='plan_'+randomUUID(),payments=new Map();let priceId,order,attempt,sub;
 const provider={source,recurringStrategy:'provider-managed',verifyPlan:async()=>{},createCheckout:async input=>{
   const providerReference='provider_'+randomUUID();sub={id:'sub_'+randomUUID(),planCode:input.planCode,customerCode:'customer_qa',environment:'SANDBOX',status:'active',periodStart:new Date(),periodEnd:new Date(Date.now()+30*86400000),autoRenews:true};
   payments.set(providerReference,{reference:providerReference,status:'success',environment:'SANDBOX',amountMinor:input.amountMinor,currency:input.currency,
    providerId:'payment_'+randomUUID(),paidAt:new Date(),email:input.email,customerCode:'customer_qa',metadata:input.metadata,authorizationCode:null,reusable:false,planCode:input.planCode,managedSubscription:sub});
   return {reference:input.reference,providerReference,url:'https://checkout.example.test/'+providerReference};
 },verify:async ref=>payments.get(ref),managedSubscription:async()=>sub,handleWebhook:raw=>JSON.parse(raw),cancelSubscription:async()=>{sub.autoRenews=false;}};
 const router={candidates:async()=>[provider],get:()=>provider,run:async(p,fn)=>fn()},events=new BillingEventsService(db,router),checkout=new CheckoutService(db,router,events);
 beforeAll(async()=>{
  await db.product.create({data:{sku,kind:'SUBSCRIPTION',intervalMonths:1,units:1}});
  const price=await db.priceCatalog.create({data:{sku,channel:'WEB',country:'ZZ',currency:'USD',amountMinor:1200n,effectiveFrom:new Date(0)}});priceId=price.id;
  await db.providerPlan.create({data:{priceId,source,environment:'SANDBOX',planCode:plan}});
 });
 async function delivery(data){const raw=Buffer.from(JSON.stringify({eventId:randomUUID(),eventType:'customer.subscription.updated',data:{...data,domain:'test'}}));await events.accept(raw,'qa',source);const event=await db.webhookEvent.findFirst({where:{provider:source,eventId:JSON.parse(raw).eventId}});await events.handleEvent(event.id);}
 test('provider checkout references persist and a paid subscription grants the common entitlement exactly once',async()=>{
  const body={sku,country:'ZZ',currency:'USD',method:'card',email:'qa@example.test',recurringConsent:true,requestKey:randomUUID()};
  order=await checkout.create(member,body);attempt=await db.paymentAttempt.findFirst({where:{orderId:order.orderId}});expect(attempt.providerReference).toMatch(/^provider_/);
  await checkout.verify(member,order.orderId);await checkout.verify(member,order.orderId);
  const ent=await db.entitlement.findFirst({where:{memberId:member,environment:'SANDBOX'}});expect(ent).toMatchObject({state:'ACTIVE',source,subscriptionReference:sub.id});
  expect(ent.periodEnd.toISOString()).toBe(sub.periodEnd.toISOString());
  await expect(checkout.create(member,{...body,requestKey:randomUUID()})).rejects.toThrow('membership');
 });
 test('renewal uses current provider state and duplicate deliveries do not add access twice',async()=>{
  sub={...sub,periodStart:sub.periodEnd,periodEnd:new Date(+sub.periodEnd+30*86400000)};
  await delivery({subscriptionCode:sub.id});await delivery({subscriptionCode:sub.id});
  const ent=await db.entitlement.findFirst({where:{memberId:member}});expect(ent.periodEnd.toISOString()).toBe(sub.periodEnd.toISOString());
 });
 test('cancellation preserves paid time and an old event cannot restart renewal',async()=>{
  const ent=await db.entitlement.findFirst({where:{memberId:member}});await checkout.cancel(member,ent.id,false);await delivery({subscriptionCode:sub.id});
  const current=await db.entitlement.findUnique({where:{id:ent.id}});expect(current.autoRenews).toBe(false);expect(current.periodEnd.toISOString()).toBe(sub.periodEnd.toISOString());expect(current.state).toBe('ACTIVE');
 });
 test('disputed subscriptions are not silently restored by a later subscription event',async()=>{
  const ent=await db.entitlement.findFirst({where:{memberId:member}});await db.paymentOrder.update({where:{id:order.orderId},data:{status:'DISPUTED'}});await db.entitlement.update({where:{id:ent.id},data:{state:'SUSPENDED'}});
  await delivery({subscriptionCode:sub.id});expect((await db.entitlement.findUnique({where:{id:ent.id}})).state).toBe('SUSPENDED');
 });
});

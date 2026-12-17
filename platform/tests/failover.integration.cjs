const { PrismaClient } = require("@prisma/client");
const { randomUUID, randomBytes } = require("node:crypto");
if (!process.env.PRICING_TEST_DATABASE_URL)
  throw Error("Disposable database required");
process.env.DATABASE_URL = process.env.PRICING_TEST_DATABASE_URL;
process.env.BILLING_ENVIRONMENT = "SANDBOX";
process.env.BILLING_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const { CheckoutService } = require("../dist/checkout.service");
const { BillingEventsService } = require("../dist/billing-events.service");
const { ProviderError } = require("../dist/payment-provider");
const db = new PrismaClient();
const member = randomUUID();
const sku = "qa_" + randomUUID();
let firstCalls = 0,
  secondCalls = 0,
  ambiguous = false;
const first = {
  source: "WEB_PAYSTACK",
  createCheckout: async () => {
    firstCalls++;
    throw new ProviderError("Unavailable", ambiguous, true);
  },
};
const transactions = new Map();
const second = {
  source: "WEB_FLUTTERWAVE",
  recurringStrategy: "merchant-token",
  createCheckout: async (input) => {
    secondCalls++;
    transactions.set(input.reference, {
      reference: input.reference,
      amountMinor: input.amountMinor,
      currency: input.currency,
      status: "success",
      metadata: input.metadata,
      email: input.email,
      customerCode: "123",
      environment: "SANDBOX",
      providerId: randomUUID(),
      paidAt: new Date(),
      reusable: true,
      authorizationCode: "token",
      planCode: null,
    });
    return {
      reference: input.reference,
      url: "https://checkout.flutterwave.com/checkout/" + input.reference,
    };
  },
  verify: async (ref) => transactions.get(ref),
};
const router = {
  candidates: async () => [first, second],
  get: (source) => (source === "WEB_FLUTTERWAVE" ? second : first),
  run: async (p, fn) => fn(),
};
const events = new BillingEventsService(db, router),
  checkout = new CheckoutService(db, router, events);
beforeAll(async () => {
  await db.product.create({
    data: { sku, kind: "CONSUMABLE", creditKind: "SUPER_LIKE", units: 5 },
  });
  await db.priceCatalog.create({
    data: {
      sku,
      channel: "WEB",
      country: "NG",
      currency: "NGN",
      amountMinor: 500n,
      effectiveFrom: new Date(0),
    },
  });
});
afterAll(() => db.$disconnect());
const body = () => ({
  sku,
  country: "NG",
  currency: "NGN",
  method: "card",
  email: "member@example.test",
  requestKey: randomUUID(),
});
test("a definitive primary error fails over once, and Flutterwave settles using its own evidence", async () => {
  const result = await checkout.create(member, body());
  expect(firstCalls).toBe(1);
  expect(secondCalls).toBe(1);
  await checkout.verify(member, result.orderId);
  const credit = await db.creditLedger.findFirstOrThrow({
    where: { effectKey: "purchase-" + result.orderId },
  });
  expect(credit.source).toBe("WEB_FLUTTERWAVE");
  expect(credit.delta).toBe(5n);
});
test("an uncertain primary submission blocks fallback and replay", async () => {
  ambiguous = true;
  const before = secondCalls,
    b = body();
  await expect(checkout.create(member, b)).rejects.toMatchObject({
    status: 503,
  });
  await checkout.create(member, b);
  expect(secondCalls).toBe(before);
});
test('Flutterwave token subscriptions renew once and clear a failed Paystack plan binding',async()=>{
 const subscriptionSku='qa_'+randomUUID(),owner=randomUUID();
 await db.product.create({data:{sku:subscriptionSku,kind:'SUBSCRIPTION',intervalMonths:1}});
 const price=await db.priceCatalog.create({data:{sku:subscriptionSku,channel:'WEB',country:'NG',currency:'NGN',amountMinor:900n,effectiveFrom:new Date(0)}});
 await db.providerPlan.create({data:{priceId:price.id,source:'WEB_PAYSTACK',environment:'SANDBOX',planCode:'PLN_test'}});
 let renewals=0;
 const native={source:'WEB_PAYSTACK',verifyPlan:async()=>{},createCheckout:async()=>{throw new ProviderError('Definitive failure',false,true)}};
 const token={...second,chargeAuthorization:async input=>{
  renewals++;return {reference:input.reference,status:'success',amountMinor:input.amountMinor,currency:input.currency,environment:'SANDBOX',customerCode:'123',email:input.email};
 }};
 const routing={candidates:async()=>[native,token],get:()=>token,run:async(p,fn)=>fn()};
 const lifecycle=new BillingEventsService(db,routing),startCheckout=new CheckoutService(db,routing,lifecycle);
 const order=await startCheckout.create(owner,{...body(),sku:subscriptionSku,recurringConsent:true});
 expect((await db.paymentOrder.findUnique({where:{id:order.orderId}})).planCode).toBeNull();
 await startCheckout.verify(owner,order.orderId);
 const entitlement=await db.entitlement.findFirstOrThrow({where:{memberId:owner}});
 expect(entitlement.source).toBe('WEB_FLUTTERWAVE');
 await db.entitlement.update({where:{id:entitlement.id},data:{periodStart:new Date(Date.now()-31*86400000),periodEnd:new Date(Date.now()-1000)}});
 process.env.BILLING_DUNNING_RETRY_HOURS='24,72,120';process.env.BILLING_DUNNING_GRACE_HOURS='168';
 await lifecycle.processDunning();await lifecycle.processDunning();
 expect(renewals).toBe(1);
 expect((await db.entitlement.findUnique({where:{id:entitlement.id}})).periodEnd.getTime()).toBeGreaterThan(Date.now());
});

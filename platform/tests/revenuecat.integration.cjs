const { PrismaClient } = require("@prisma/client");
const { randomUUID, randomBytes } = require("node:crypto");
if (!process.env.PRICING_TEST_DATABASE_URL)
  throw Error("Disposable database required");
process.env.DATABASE_URL = process.env.PRICING_TEST_DATABASE_URL;
process.env.BILLING_ENVIRONMENT = "SANDBOX";
process.env.BILLING_ENCRYPTION_KEY = randomBytes(32).toString("hex");
const { RevenueCatService } = require("../dist/revenuecat");
const { EntitlementService } = require("../dist/entitlements");
const db = new PrismaClient(),
  entitlements = new EntitlementService(db);
const states = new Map();
const app = "app_" + randomUUID();
const service = new RevenueCatService(db, entitlements, {
  subscriber: async (id) => ({
    request_date_ms: Date.now(),
    subscriber: { original_app_user_id: id, ...states.get(id) },
  }),
});
let monthly, annual, boost;
beforeAll(async () => {
  monthly = app + ".monthly";
  annual = app + ".annual";
  boost = app + ".boost";
  for (const [productId, sku] of [
    [monthly, "premium_monthly"],
    [annual, "premium_annual"],
    [boost, "boost_5"],
  ])
    await db.storeProduct.create({
      data: {
        appId: app,
        environment: "SANDBOX",
        source: "APPLE",
        productId,
        sku,
      },
    });
});
afterAll(() => db.$disconnect());
function subscription(product, extra = {}) {
  return {
    subscriptions: {
      [product]: {
        store: "app_store",
        is_sandbox: true,
        store_transaction_id: randomUUID(),
        purchase_date: new Date(Date.now() - 60000).toISOString(),
        expires_date: new Date(Date.now() + 86400000).toISOString(),
        ...extra,
      },
    },
  };
}
function consumable(id) {
  return {
    non_subscriptions: {
      [boost]: [
        {
          store: "app_store",
          is_sandbox: true,
          store_transaction_id: id,
          purchase_date: new Date().toISOString(),
        },
      ],
    },
  };
}
test("initial store purchase, renewal and cancellation share the PostgreSQL entitlement", async () => {
  const member = randomUUID();
  await entitlements.reserve(member, "premium_monthly", "APPLE");
  states.set(member, subscription(monthly));
  await service.reconcile(member);
  let current = await entitlements.current(member);
  expect(current.items).toHaveLength(1);
  expect(current.items[0].source).toBe("APPLE");
  states.set(
    member,
    subscription(monthly, {
      expires_date: new Date(Date.now() + 2 * 86400000).toISOString(),
      unsubscribe_detected_at: new Date().toISOString(),
    }),
  );
  await service.reconcile(member);
  current = await entitlements.current(member);
  expect(current.items[0].autoRenews).toBe(false);
  expect(current.items).toHaveLength(1);
});
test("billing grace, expiration, refund and product changes use the fetched store state", async () => {
  const member = randomUUID();
  states.set(
    member,
    subscription(monthly, {
      expires_date: new Date(Date.now() - 1000).toISOString(),
      grace_period_expires_date: new Date(Date.now() + 3600000).toISOString(),
    }),
  );
  await service.reconcile(member);
  expect((await entitlements.current(member)).items[0].state).toBe("GRACE");
  states.set(member, subscription(annual));
  await service.reconcile(member);
  expect((await entitlements.current(member)).items[0].sku).toBe(
    "premium_annual",
  );
  states.set(
    member,
    subscription(annual, { refunded_at: new Date().toISOString() }),
  );
  await service.reconcile(member);
  expect((await entitlements.current(member)).items).toHaveLength(0);
  states.set(member, { subscriptions: {} });
  await service.reconcile(member);
  expect((await entitlements.current(member)).items).toHaveLength(0);
});
test("concurrent sync credits one transaction once and rejects transfer to another UUID", async () => {
  const member = randomUUID(),
    transaction = randomUUID();
  states.set(member, consumable(transaction));
  await Promise.all([service.reconcile(member), service.reconcile(member)]);
  expect((await entitlements.balances(member)).items[0].units).toBe("5");
  const other = randomUUID();
  states.set(other, consumable(transaction));
  await expect(service.reconcile(other)).rejects.toThrow("ownership");
});
test("concurrent spends never overdraw and a replay never consumes twice", async () => {
  const member = randomUUID();
  states.set(member, consumable(randomUUID()));
  await service.reconcile(member);
  const key = randomUUID();
  await entitlements.spend(member, "BOOST", 2n, key);
  await entitlements.spend(member, "BOOST", 2n, key);
  const results = await Promise.allSettled([
    entitlements.spend(member, "BOOST", 2n, randomUUID()),
    entitlements.spend(member, "BOOST", 2n, randomUUID()),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect((await entitlements.balances(member)).items[0].units).toBe("1");
});
test("an existing web membership prevents a store entitlement and opens one review case", async () => {
  const member = randomUUID();
  await db.entitlement.create({
    data: {
      memberId: member,
      environment: "SANDBOX",
      source: "WEB_PAYSTACK",
      sku: "premium_monthly",
      state: "ACTIVE",
      periodEnd: new Date(Date.now() + 86400000),
    },
  });
  states.set(member, subscription(monthly));
  expect(await service.reconcile(member)).toMatchObject({
    reviewRequired: true,
  });
  expect(await service.reconcile(member)).toMatchObject({
    reviewRequired: true,
  });
  expect(
    await db.trustReviewCase.count({
      where: {
        memberId: member,
        reasonCode: "OVERLAPPING_STORE_SUBSCRIPTIONS",
      },
    }),
  ).toBe(1);
  expect((await entitlements.current(member)).items[0].source).toBe(
    "WEB_PAYSTACK",
  );
});
test("signed consumable refund is a permanent tombstone even when delivered before its purchase", async () => {
  const member = randomUUID(),
    transaction = randomUUID();
  states.set(member, consumable(transaction));
  const event = {
    id: randomUUID(),
    type: "CANCELLATION",
    cancel_reason: "CUSTOMER_SUPPORT",
    app_id: app,
    app_user_id: member,
    environment: "SANDBOX",
    event_timestamp_ms: Date.now(),
    purchased_at_ms: Date.now() - 1000,
    store: "APP_STORE",
    product_id: boost,
    transaction_id: transaction,
  };
  await service.reconcile(member, event);
  await service.reconcile(member);
  expect((await entitlements.balances(member)).items).toHaveLength(0);
  const second = randomUUID();
  states.set(member, consumable(second));
  await service.reconcile(member);
  await service.reconcile(member, { ...event, transaction_id: second });
  await service.reconcile(member, { ...event, transaction_id: second });
  expect((await entitlements.balances(member)).items[0].units).toBe("0");
});
test("sandbox snapshots cannot grant production purchases", async () => {
  const member = randomUUID();
  states.set(member, subscription(monthly, { is_sandbox: false }));
  await service.reconcile(member);
  expect((await entitlements.current(member)).items).toHaveLength(0);
});
test("RevenueCat stores a signed event once and its BullMQ job fulfils the purchase once", async () => {
  const { RevenueCatApi } = require("../dist/revenuecat-api");
  const { BillingEventWorker } = require("../dist/billing-events.worker");
  const { createHmac } = require("node:crypto");
  process.env.REVENUECAT_APP_IDS = app;
  process.env.REVENUECAT_WEBHOOK_SECRET = "s".repeat(32);
  process.env.REVENUECAT_WEBHOOK_AUTHORIZATION = "Bearer " + "a".repeat(32);
  service.api.event = (...args) => new RevenueCatApi().event(...args);
  const member = randomUUID(),
    transaction = randomUUID();
  states.set(member, consumable(transaction));
  const payload = {
    event: {
      id: randomUUID(),
      app_id: app,
      app_user_id: member,
      type: "NON_RENEWING_PURCHASE",
      environment: "SANDBOX",
      event_timestamp_ms: Date.now(),
      store: "APP_STORE",
      product_id: boost,
      transaction_id: transaction,
    },
  };
  const raw = Buffer.from(JSON.stringify(payload)),
    timestamp = Math.floor(Date.now() / 1000);
  const signature =
    "t=" +
    timestamp +
    ",v1=" +
    createHmac("sha256", process.env.REVENUECAT_WEBHOOK_SECRET)
      .update(timestamp + ".")
      .update(raw)
      .digest("hex");
  await Promise.all([
    service.accept(
      raw,
      process.env.REVENUECAT_WEBHOOK_AUTHORIZATION,
      signature,
    ),
    service.accept(
      raw,
      process.env.REVENUECAT_WEBHOOK_AUTHORIZATION,
      signature,
    ),
  ]);
  const event = await db.webhookEvent.findFirstOrThrow({
    where: { provider: "REVENUECAT", eventId: payload.event.id },
  });
  expect(
    await db.webhookEvent.count({
      where: { provider: "REVENUECAT", eventId: payload.event.id },
    }),
  ).toBe(1);
  const worker = new BillingEventWorker(
    db,
    { processDunning: async () => {}, handleEvent: async () => {} },
    undefined,
    service,
  );
  try {
    await worker.onModuleInit();
    const deadline = Date.now() + 10000;
    while (
      Date.now() < deadline &&
      !(await db.webhookEvent.findUnique({ where: { id: event.id } }))
        .processedAt
    )
      await new Promise((r) => setTimeout(r, 100));
    expect(
      (await db.webhookEvent.findUnique({ where: { id: event.id } }))
        .processedAt,
    ).not.toBeNull();
    expect((await entitlements.balances(member)).items[0].units).toBe("5");
    await service.handleEvent(event.id);
    expect((await entitlements.balances(member)).items[0].units).toBe("5");
  } finally {
    await worker.onModuleDestroy();
  }
}, 15000);
test("a cancelled store reservation is released only after the server checks the customer snapshot", async () => {
  const member = randomUUID();
  states.set(member, { subscriptions: {} });
  const reservation = await entitlements.reserve(
    member,
    "premium_monthly",
    "APPLE",
  );
  await service.releaseReservation(member, reservation.id);
  expect(
    (await db.entitlement.findUnique({ where: { id: reservation.id } })).state,
  ).toBe("REVOKED");
  const next = await entitlements.reserve(member, "premium_monthly", "APPLE");
  states.set(member, subscription(monthly));
  await service.reconcile(member);
  await expect(
    service.releaseReservation(member, next.id),
  ).rejects.toMatchObject({ status: 409 });
});
test('resubscribing after expiry or after releasing a reservation reuses the existing store identity',async()=>{
 const member=randomUUID();
 states.set(member,subscription(monthly));await service.reconcile(member);
 const first=await db.entitlement.findFirstOrThrow({where:{memberId:member}});
 states.set(member,{subscriptions:{}});await service.reconcile(member);
 await entitlements.reserve(member,'premium_monthly','APPLE');
 states.set(member,subscription(monthly));await service.reconcile(member);
 const current=await db.entitlement.findFirstOrThrow({where:{memberId:member,state:'ACTIVE'}});
 expect(current.id).toBe(first.id);
 expect((await entitlements.current(member)).items).toHaveLength(1);
});
test('a subscription review does not withhold independently verified consumable purchases',async()=>{
 const member=randomUUID();
 await db.entitlement.create({data:{memberId:member,environment:'SANDBOX',source:'WEB_PAYSTACK',sku:'premium_monthly',state:'ACTIVE',periodEnd:new Date(Date.now()+86400000)}});
 states.set(member,{...subscription(monthly),...consumable(randomUUID())});
 expect(await service.reconcile(member)).toMatchObject({reviewRequired:true});
 expect((await entitlements.balances(member)).items[0].units).toBe('5');
});

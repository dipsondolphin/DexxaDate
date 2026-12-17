const { FlutterwaveAdapter, majorToMinor } = require("../dist/flutterwave");
const config = {
  secretKey: "FLWSECK_TEST-" + "a".repeat(24),
  webhookHash: "h".repeat(32),
  apiOrigin: "https://api.flutterwave.com",
  callbackUrl: "https://example.test/return",
  environment: "SANDBOX",
};
const input = {
  reference: "test-reference",
  amountMinor: 999n,
  currency: "USD",
  method: "card",
  email: "member@example.test",
};
test("Flutterwave converts currency amounts exactly and rejects excessive fractions", () => {
  expect(majorToMinor("9.99", "USD")).toBe(999n);
  expect(majorToMinor("123", "JPY")).toBe(123n);
  expect(majorToMinor("1.234", "KWD")).toBe(1234n);
  expect(() => majorToMinor("1.234", "USD")).toThrow();
  expect(() => majorToMinor(1e30, "USD")).toThrow();
});
test("Flutterwave accepts its test checkout host only in sandbox and binds server amount", async () => {
  let body;
  const adapter = new FlutterwaveAdapter(config, async (url, options) => {
    expect(url).toBe("https://api.flutterwave.com/v3/payments");
    body = JSON.parse(options.body);
    return Response.json({
      status: "success",
      data: { link: "https://checkout-v2.dev-flutterwave.com/pay/abc" },
    });
  });
  expect((await adapter.createCheckout(input)).reference).toBe(input.reference);
  expect(body.amount).toBe("9.99");
  expect(body.meta).toBeUndefined();
  const live = new FlutterwaveAdapter(
    { ...config, environment: "LIVE", secretKey: "FLWSECK-" + "a".repeat(24) },
    async () =>
      Response.json({
        status: "success",
        data: { link: "https://checkout-v2.dev-flutterwave.com/pay/abc" },
      }),
  );
  await expect(live.createCheckout(input)).rejects.toMatchObject({
    ambiguous: true,
  });
});
test("Flutterwave verifies webhook authentication and reference binding", async () => {
  const adapter = new FlutterwaveAdapter(config, async () =>
    Response.json({
      status: "success",
      data: {
        id: 1,
        flw_ref: "FLW_1",
        tx_ref: "different",
        amount: 9.99,
        currency: "USD",
        customer: { id: 2, email: input.email },
        created_at: new Date().toISOString(),
        status: "successful",
      },
    }),
  );
  const raw = Buffer.from(
    JSON.stringify({
      event: "charge.completed",
      data: { tx_ref: input.reference },
    }),
  );
  expect(adapter.handleWebhook(raw, config.webhookHash).eventType).toBe(
    "charge.completed",
  );
  expect(() => adapter.handleWebhook(raw, "wrong")).toThrow();
  await expect(adapter.verify(input.reference)).rejects.toThrow(
    "reference mismatch",
  );
});

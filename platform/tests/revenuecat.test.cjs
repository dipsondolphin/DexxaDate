const { RevenueCatApi } = require("../dist/revenuecat-api");
const { createHmac, randomUUID } = require("node:crypto");
process.env.BILLING_ENVIRONMENT = "SANDBOX";
process.env.REVENUECAT_WEBHOOK_AUTHORIZATION = "Bearer " + "a".repeat(32);
process.env.REVENUECAT_WEBHOOK_SECRET = "s".repeat(32);
process.env.REVENUECAT_APP_IDS = "app_test";
const event = {
  id: randomUUID(),
  type: "INITIAL_PURCHASE",
  app_id: "app_test",
  app_user_id: randomUUID(),
  environment: "SANDBOX",
  event_timestamp_ms: Date.now(),
};
function signed(value = event, t = Math.floor(Date.now() / 1000)) {
  const raw = Buffer.from(JSON.stringify({ event: value }));
  return {
    raw,
    signature:
      "t=" +
      t +
      ",v1=" +
      createHmac("sha256", process.env.REVENUECAT_WEBHOOK_SECRET)
        .update(t + ".")
        .update(raw)
        .digest("hex"),
  };
}
test("RevenueCat verifies timestamped HMAC, authorization, application and environment", () => {
  const api = new RevenueCatApi();
  const { raw, signature } = signed();
  expect(
    api.event(raw, process.env.REVENUECAT_WEBHOOK_AUTHORIZATION, signature).id,
  ).toBe(event.id);
  expect(() => api.event(raw, "wrong", signature)).toThrow();
  expect(() =>
    api.event(
      Buffer.concat([raw, Buffer.from(" ")]),
      process.env.REVENUECAT_WEBHOOK_AUTHORIZATION,
      signature,
    ),
  ).toThrow();
  const old = signed(event, Math.floor(Date.now() / 1000) - 600);
  expect(() =>
    api.event(
      old.raw,
      process.env.REVENUECAT_WEBHOOK_AUTHORIZATION,
      old.signature,
    ),
  ).toThrow();
  const live = signed({ ...event, environment: "PRODUCTION" });
  expect(() =>
    api.event(
      live.raw,
      process.env.REVENUECAT_WEBHOOK_AUTHORIZATION,
      live.signature,
    ),
  ).toThrow();
});
test("RevenueCat snapshot is bound to our UUID and uses a server secret", async () => {
  process.env.REVENUECAT_API_ORIGIN = "https://api.revenuecat.com";
  process.env.REVENUECAT_SECRET_KEY = "sk_" + "x".repeat(30);
  const api = new RevenueCatApi(async (url, options) => {
    expect(url).toBe(
      "https://api.revenuecat.com/v1/subscribers/" + event.app_user_id,
    );
    expect(options.headers.Authorization).toBe(
      "Bearer " + process.env.REVENUECAT_SECRET_KEY,
    );
    return Response.json({
      request_date_ms: Date.now(),
      subscriber: { original_app_user_id: randomUUID() },
    });
  });
  await expect(api.subscriber(event.app_user_id)).rejects.toThrow("binding");
});

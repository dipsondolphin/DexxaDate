import { providerJson } from "./provider-json";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const eventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.string().max(100),
  app_id: z.string().min(1).max(200),
  app_user_id: z.uuid(),
  environment: z.enum(["SANDBOX", "PRODUCTION"]),
  event_timestamp_ms: z.number().int().safe().positive(),
  store: z.string().optional(),
  product_id: z.string().max(255).optional(),
  transaction_id: z.string().max(255).optional(),
  cancel_reason: z.string().optional(),
  purchased_at_ms: z.number().int().safe().positive().optional(),
});
export type StoreEvent = z.infer<typeof eventSchema>;
export class RevenueCatApi {
  constructor(private fetcher: typeof fetch = fetch) {}
  event(raw: Buffer, authorization: string, signature: string): StoreEvent {
    const auth = process.env.REVENUECAT_WEBHOOK_AUTHORIZATION ?? "";
    const key = process.env.REVENUECAT_WEBHOOK_SECRET ?? "";
    const expected = Buffer.from(auth),
      actual = Buffer.from(authorization);
    const parts = /^t=(\d{1,12}),v1=([a-f\d]{64})$/i.exec(signature);
    if (
      auth.length < 24 ||
      key.length < 24 ||
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual) ||
      !parts ||
      Math.abs(Date.now() / 1000 - Number(parts[1])) > 300 ||
      raw.length > 524288
    )
      throw Error("Invalid RevenueCat signature");
    const digest = createHmac("sha256", key)
      .update(parts[1] + ".")
      .update(raw)
      .digest();
    if (!timingSafeEqual(digest, Buffer.from(parts[2], "hex")))
      throw Error("Invalid RevenueCat signature");
    const event = eventSchema.parse(JSON.parse(raw.toString("utf8")).event);
    const mode =
      process.env.BILLING_ENVIRONMENT === "LIVE" ? "PRODUCTION" : "SANDBOX";
    const apps = (process.env.REVENUECAT_APP_IDS ?? "")
      .split(",")
      .filter(Boolean);
    if (event.environment !== mode || !apps.includes(event.app_id))
      throw Error("Wrong RevenueCat application or environment");
    return event;
  }
  async subscriber(
    memberId: string,
  ): Promise<{ request_date_ms: number; subscriber: Record<string, any> }> {
    if (
      !z.uuid().safeParse(memberId).success ||
      process.env.REVENUECAT_API_ORIGIN !== "https://api.revenuecat.com" ||
      (process.env.REVENUECAT_SECRET_KEY ?? "").length < 20
    )
      throw Error("RevenueCat is not configured");
    const response = await this.fetcher(
      process.env.REVENUECAT_API_ORIGIN +
        "/v1/subscribers/" +
        encodeURIComponent(memberId),
      {
        headers: {
          Authorization: "Bearer " + process.env.REVENUECAT_SECRET_KEY,
          "Content-Type": "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw Error("RevenueCat snapshot unavailable");
    }
    const value = (await providerJson(response, 1048576)) as any;
    if (
      !Number.isSafeInteger(value.request_date_ms) ||
      !value.subscriber ||
      value.subscriber.original_app_user_id !== memberId
    )
      throw Error("RevenueCat customer binding requires review");
    return value;
  }
}

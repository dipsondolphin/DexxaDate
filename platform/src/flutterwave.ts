import { providerJson } from "./provider-json";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  PaymentProvider,
  CheckoutInput,
  RefundInput,
  VerifiedTransaction,
  ProviderError,
  BillingEnvironment,
} from "./payment-provider";

type Row = Record<string, any>;
function row(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ProviderError("Invalid Flutterwave response");
  return value as Row;
}
function identifier(value: unknown): string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0)
    return String(value);
  if (typeof value === "string" && /^[A-Za-z0-9_.:/-]{1,200}$/.test(value))
    return value;
  throw new ProviderError("Invalid Flutterwave reference");
}
function numericId(value: unknown) {
  const id = identifier(value);
  if (!/^[1-9]\d*$/.test(id))
    throw new ProviderError("Numeric provider identifier required");
  return id;
}
export function currencyDigits(currency: string) {
  if (
    !/^[A-Z]{3}$/.test(currency) ||
    !Intl.supportedValuesOf("currency").includes(currency)
  )
    throw new ProviderError("Unknown currency");
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
  }).resolvedOptions().maximumFractionDigits!;
}
export function majorToMinor(value: unknown, currency: string): bigint {
  if (typeof value !== "string" && typeof value !== "number")
    throw new ProviderError("Invalid money");
  const text = String(value);
  if (
    !/^\d+(\.\d+)?$/.test(text) ||
    (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER)
  )
    throw new ProviderError("Invalid money");
  const [whole, fraction = ""] = text.split(".");
  const digits = currencyDigits(currency);
  if (fraction.length > digits && /[1-9]/.test(fraction.slice(digits)))
    throw new ProviderError("Unsupported fractional amount");
  const result =
    BigInt(whole) * 10n ** BigInt(digits) +
    BigInt(fraction.slice(0, digits).padEnd(digits, "0") || "0");
  if (result > 9223372036854775807n)
    throw new ProviderError("Amount outside supported range");
  return result;
}
function minorToMajor(value: bigint, currency: string) {
  if (value <= 0n || value > 9223372036854775807n)
    throw new ProviderError("Invalid amount");
  const digits = currencyDigits(currency);
  const text = value.toString().padStart(digits + 1, "0");
  return digits ? text.slice(0, -digits) + "." + text.slice(-digits) : text;
}
export class FlutterwaveAdapter implements PaymentProvider {
  readonly source = "WEB_FLUTTERWAVE" as const;
  readonly recurringStrategy = "merchant-token" as const;
  constructor(
    private config: {
      secretKey: string;
      webhookHash: string;
      apiOrigin: string;
      callbackUrl: string;
      environment: BillingEnvironment;
    },
    private fetcher: typeof fetch = fetch,
  ) {
    const expected =
      config.environment === "SANDBOX"
        ? /^FLWSECK_TEST-[A-Za-z0-9_-]{12,}$/
        : /^FLWSECK-(?!TEST)[A-Za-z0-9_-]{12,}$/;
    if (
      !["SANDBOX", "LIVE"].includes(config.environment) ||
      !expected.test(config.secretKey) ||
      config.webhookHash.length < 24 ||
      config.apiOrigin !== "https://api.flutterwave.com"
    )
      throw new ProviderError("Invalid Flutterwave configuration");
    const callback = new URL(config.callbackUrl);
    if (
      callback.protocol !== "https:" ||
      callback.username ||
      callback.password
    )
      throw new ProviderError("HTTPS callback required");
  }
  static fromEnv() {
    return new FlutterwaveAdapter({
      secretKey: process.env.FLUTTERWAVE_SECRET_KEY ?? "",
      webhookHash: process.env.FLUTTERWAVE_WEBHOOK_HASH ?? "",
      apiOrigin: process.env.FLUTTERWAVE_API_ORIGIN ?? "",
      callbackUrl: process.env.FLUTTERWAVE_CALLBACK_URL ?? "",
      environment: process.env.BILLING_ENVIRONMENT as BillingEnvironment,
    });
  }
  private async request(path: string, body?: Row): Promise<Row> {
    const mutation = body !== undefined;
    try {
      const response = await this.fetcher(
        this.config.apiOrigin + "/v3" + path,
        {
          method: mutation ? "POST" : "GET",
          redirect: "error",
          signal: AbortSignal.timeout(10000),
          headers: {
            Authorization: "Bearer " + this.config.secretKey,
            "Content-Type": "application/json",
          },
          ...(mutation && { body: JSON.stringify(body) }),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProviderError(
          "Flutterwave request unsuccessful",
          mutation,
          response.status >= 500 || response.status === 429,
        );
      }
      const result = row(await providerJson(response, 524288));
      if (result.status !== "success")
        throw new ProviderError("Flutterwave request declined", mutation);
      return result;
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        "Flutterwave response unavailable",
        mutation,
        true,
      );
    }
  }
  private transaction(value: unknown, reference?: string): VerifiedTransaction {
    const data = row(value);
    const ref = identifier(data.tx_ref);
    if (reference && ref !== reference)
      throw new ProviderError("Transaction reference mismatch");
    const customer = row(data.customer);
    const card = data.card ? row(data.card) : {};
    const metadata =
      data.meta && typeof data.meta === "object" ? row(data.meta) : {};
    const date = new Date(data.created_at);
    if (!Number.isFinite(+date) || typeof customer.email !== "string")
      throw new ProviderError("Invalid transaction identity");
    return {
      reference: ref,
      status: data.status === "successful" ? "success" : String(data.status),
      environment: this.config.environment,
      amountMinor: majorToMinor(data.amount, String(data.currency)),
      currency: String(data.currency),
      providerId: identifier(data.flw_ref),
      paidAt: data.status === "successful" ? date : null,
      email: customer.email,
      customerCode: identifier(customer.id),
      metadata,
      authorizationCode: typeof card.token === "string" ? card.token : null,
      reusable: typeof card.token === "string" && card.token.length > 0,
      planCode: data.payment_plan ? String(data.payment_plan) : null,
    };
  }
  async createCheckout(input: CheckoutInput) {
    if (!["card", "bank_transfer", "ussd"].includes(input.method))
      throw new ProviderError("Unsupported Flutterwave method");
    const result = await this.request("/payments", {
      tx_ref: identifier(input.reference),
      amount: minorToMajor(input.amountMinor, input.currency),
      currency: input.currency,
      redirect_url: this.config.callbackUrl,
      payment_options:
        input.method === "bank_transfer" ? "banktransfer" : input.method,
      customer: { email: input.email },
      meta: input.metadata,
    });
    try {
      const url = new URL(row(result.data).link);
      const allowed = [
        "checkout.flutterwave.com",
        ...(this.config.environment === "SANDBOX"
          ? ["checkout-v2.dev-flutterwave.com"]
          : []),
      ];
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        !allowed.includes(url.hostname) ||
        url.pathname.length < 2
      )
        throw Error();
      return { reference: input.reference, url: url.href };
    } catch {
      throw new ProviderError("Invalid Flutterwave checkout response", true);
    }
  }
  async verify(reference: string) {
    const response = await this.request(
      "/transactions/verify_by_reference?tx_ref=" +
        encodeURIComponent(identifier(reference)),
    );
    return this.transaction(response.data, reference);
  }
  handleWebhook(raw: Buffer, signature: string) {
    const expected = Buffer.from(this.config.webhookHash);
    const actual = Buffer.from(signature ?? "");
    if (
      raw.length > 524288 ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new ProviderError("Invalid Flutterwave signature");
    const value = row(JSON.parse(raw.toString("utf8")));
    if (typeof value.event !== "string" || value.event.length > 100)
      throw new ProviderError("Invalid Flutterwave event");
    return {
      eventId: createHash("sha256").update(raw).digest("hex"),
      eventType: value.event,
      data: row(value.data),
    };
  }
  async refund(input: RefundInput) {
    const transaction = row(
      (
        await this.request(
          "/transactions/verify_by_reference?tx_ref=" +
            encodeURIComponent(identifier(input.reference)),
        )
      ).data,
    );
    const verified = this.transaction(transaction, input.reference);
    if (
      verified.currency !== input.currency ||
      input.amountMinor > verified.amountMinor
    )
      throw new ProviderError("Refund mismatch");
    const result = row(
      (
        await this.request(
          "/transactions/" + numericId(transaction.id) + "/refund",
          { amount: minorToMajor(input.amountMinor, input.currency) },
        )
      ).data,
    );
    return {
      id: numericId(result.id),
      status:
        result.status === "completed" ? "processed" : String(result.status),
    };
  }
  private async listed(path: string, id: string) {
    // The documented list endpoint returns page_info. Bound operator recovery work.
    for (let page = 1; page <= 100; page++) {
      const result = await this.request(path + "?page=" + page);
      if (!Array.isArray(result.data))
        throw new ProviderError("Invalid provider listing");
      const found = result.data
        .map(row)
        .find((value: Row) => String(value.id) === id);
      if (found) return found;
      const pages = result.meta?.page_info?.total_pages;
      if (!Number.isSafeInteger(pages) || page >= pages) break;
    }
    throw new ProviderError("Provider record requires manual reconciliation");
  }
  async fetchRefund(id: string) {
    const refund = await this.listed("/refunds", numericId(id));
    const transaction = this.transaction(
      (
        await this.request(
          "/transactions/" +
            numericId(refund.transaction_id ?? refund.tx_id) +
            "/verify",
        )
      ).data,
    );
    return {
      id,
      status:
        refund.status === "completed" ? "processed" : String(refund.status),
      providerId: transaction.providerId,
      amountMinor: majorToMinor(refund.amount_refunded, transaction.currency),
      currency: transaction.currency,
    };
  }
  async fetchDispute(id: string) {
    const dispute = await this.listed("/chargebacks", numericId(id));
    const transaction = this.transaction(
      (
        await this.request(
          "/transactions/" + numericId(dispute.transaction_id) + "/verify",
        )
      ).data,
    );
    if (transaction.providerId !== identifier(dispute.flw_ref))
      throw new ProviderError("Dispute transaction mismatch");
    return {
      id,
      status: String(dispute.status),
      resolution: ["won", "reversed"].includes(dispute.status) ? "won" : null,
      providerId: transaction.providerId,
      amountMinor: majorToMinor(dispute.amount, transaction.currency),
      currency: transaction.currency,
    };
  }
  async verifyPlan(input: {
    planCode: string;
    amountMinor: bigint;
    currency: string;
    intervalMonths: number;
  }) {
    const plan = row(
      (await this.request("/payment-plans/" + numericId(input.planCode))).data,
    );
    const interval: Record<number, string> = {
      1: "monthly",
      3: "quarterly",
      12: "yearly",
    };
    if (
      plan.status !== "active" ||
      plan.currency !== input.currency ||
      plan.interval !== interval[input.intervalMonths] ||
      majorToMinor(plan.amount, input.currency) !== input.amountMinor
    )
      throw new ProviderError("Flutterwave plan mismatch");
  }
  async fetchSubscription(code: string) {
    const plan = await this.listed("/subscriptions", numericId(code));
    return {
      code,
      emailToken: "",
      status: String(plan.status),
      planCode: String(plan.plan),
      email: String(row(plan.customer).customer_email),
      customerCode: identifier(row(plan.customer).id),
      nextPaymentDate: null,
      createdAt: new Date(plan.created_at),
    };
  }
  async cancelSubscription(input: { code: string }) {
    await this.request(
      "/subscriptions/" + numericId(input.code) + "/cancel",
      {},
    );
  }
  async chargeAuthorization(
    input: Omit<CheckoutInput, "method" | "planCode"> & {
      authorizationCode: string;
    },
  ) {
    await this.request("/tokenized-charges", {
      token: input.authorizationCode,
      email: input.email,
      currency: input.currency,
      amount: minorToMajor(input.amountMinor, input.currency),
      tx_ref: identifier(input.reference),
      meta: input.metadata,
    });
    try {
      return await this.verify(input.reference);
    } catch {
      throw new ProviderError("Charge requires reconciliation", true);
    }
  }
}

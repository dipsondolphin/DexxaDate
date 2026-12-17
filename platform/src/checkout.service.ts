import {
  Optional,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {billingAuthority,blockOverlappingGrant} from './financial-cutover';
import { BillingEnvironment, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { RevenueCatService } from "./revenuecat";
import { Database } from "./database";
import { ProviderRouter } from "./provider-router";
import { ProviderError } from "./payment-provider";
import { seal, open } from "./billing-crypto";
import { BillingEventsService } from "./billing-events.service";

const checkoutSchema = z.strictObject({
  sku: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  country: z.string().regex(/^[A-Z]{2}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  method: z.enum(["card", "bank_transfer", "ussd"]),
  email: z.email().max(254),
  requestKey: z.uuid(),
  recurringConsent: z.boolean().default(false),
});
type CheckoutInput = z.output<typeof checkoutSchema>;
const refundSchema = z.strictObject({
  amountMinor: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .transform(BigInt)
    .refine((n) => n <= 9223372036854775807n),
  requestKey: z.uuid(),
});
const orderDetails = {
  price: { include: { product: true } },
  attempts: { orderBy: { createdAt: "desc" as const } },
};
type Order = Prisma.PaymentOrderGetPayload<{ include: typeof orderDetails }>;

function input<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException("Invalid billing request");
  return parsed.data;
}
function environment(): BillingEnvironment {
  const mode = process.env.BILLING_ENVIRONMENT;
  if (mode !== "LIVE" && mode !== "SANDBOX")
    throw new ServiceUnavailableException("Billing is unavailable");
  return mode;
}
function retryableTransaction(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2034", "P2002"].includes(error.code)
  );
}

@Injectable()
export class CheckoutService {
  constructor(
    private db: Database,
    private router: ProviderRouter,
    private events: BillingEventsService,
    @Optional() private stores?: RevenueCatService,
  ) {}

  private async serial<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await this.db.$transaction(fn, {
          isolationLevel: "Serializable",
        });
      } catch (error) {
        if (!retryableTransaction(error)) throw error;
        if (i >= 2)
          throw new ConflictException(
            "Another billing operation is in progress",
          );
      }
    }
  }

  private view(order: Order) {
    const attempt = order.attempts.find(
      (a) => a.state === "READY" && a.checkoutCipher,
    );
    return {
      orderId: order.id,
      sku: order.price.sku,
      amountMinor: order.amountMinor.toString(),
      currency: order.currency,
      status: order.status,
      checkoutUrl:
        order.status === "PROCESSING" && attempt?.checkoutCipher
          ? open(attempt.checkoutCipher)
          : null,
    };
  }
  private replay(order: Order, data: CheckoutInput) {
    if (
      order.price.sku !== data.sku ||
      order.currency !== data.currency ||
      order.price.country !== data.country ||
      order.method !== data.method ||
      !order.emailCipher ||
      open(order.emailCipher) !== data.email ||
      Boolean(order.entitlementId) !== data.recurringConsent
    ) {
      throw new ConflictException(
        "This request key belongs to a different purchase",
      );
    }
    return this.view(order);
  }
  private async owned(memberId: string, id: string) {
    const order = await this.db.paymentOrder.findFirst({
      where: { id, memberId, environment: environment() },
      include: orderDetails,
    });
    if (!order) throw new NotFoundException("Order unavailable");
    return order;
  }
  async get(memberId: string, id: string) {
    return this.view(await this.owned(memberId, id));
  }
  async verify(memberId: string, id: string) {
    const order = await this.owned(memberId, id);
    if (order.status === "PROCESSING")
      await this.events.verifyAndSettle(order.id);
    return this.get(memberId, id);
  }

  async create(memberId: string, body: unknown) {
    const data = input(checkoutSchema, body);
    const mode = environment();
    const scope = { memberId, environment: mode, requestKey: data.requestKey };
    const existing = await this.db.paymentOrder.findUnique({
      where: { environment_memberId_requestKey: scope },
      include: orderDetails,
    });
    const canResume = (o: Order) =>
      o.status === "PROCESSING" &&
      o.attempts.every((a) => a.state === "FAILED");
    if (existing) {
      const view = this.replay(existing, data);
      if (!canResume(existing)) return view;
    }
    if (
      this.stores &&
      (await this.db.storeCustomer.findUnique({
        where: { memberId_environment: { memberId, environment: mode } },
      }))
    ) {
      const product = await this.db.product.findUnique({
        where: { sku: data.sku },
      });
      if (product?.kind === "SUBSCRIPTION") {
        const result = await this.stores.reconcile(memberId);
        if (result?.reviewRequired)
          throw new ConflictException("An existing purchase needs review");
      }
    }
    const providers = await this.router.candidates(
      data.country,
      data.currency,
      data.method,
    );
    const primary = providers[0];
    if (!primary)
      throw new ServiceUnavailableException("No payment provider is available");
    const reservation = await this.serial(async (tx) => {
      await billingAuthority(tx);
      const previous = await tx.paymentOrder.findUnique({
        where: { environment_memberId_requestKey: scope },
        include: orderDetails,
      });
      if (previous) return { existing: previous } as const;
      const now = new Date();
      const price = await tx.priceCatalog.findFirst({
        where: {
          sku: data.sku,
          country: data.country,
          currency: data.currency,
          channel: "WEB",
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
        include: { product: true },
      });
      if (!price)
        throw new NotFoundException("No active web price for this product");
      const subscription = price.product.kind === "SUBSCRIPTION";
      if (
        subscription !== data.recurringConsent ||
        (subscription && data.method !== "card")
      ) {
        throw new BadRequestException(
          "Recurring purchases require card billing and recurring payment consent",
        );
      }
      if(subscription){
        await blockOverlappingGrant(tx,memberId);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${mode+':'+memberId},0))::text`;
        await tx.entitlement.updateMany({where:{memberId,environment:mode,state:'ACTIVE',autoRenews:false,periodEnd:{lte:now}},data:{state:'EXPIRED'}});
        if(await tx.entitlement.findFirst({where:{memberId,environment:mode,state:{in:['PENDING','ACTIVE','GRACE','SUSPENDED']}}}))
          throw new ConflictException('A membership is already active or pending');
      }
      const entitlement = subscription
        ? await tx.entitlement.create({
            data: {
              memberId,
              environment: mode,
              source: primary.source,
              sku: price.sku,
              state: "PENDING",
              autoRenews: true,
            },
          })
        : null;
      const order = await tx.paymentOrder.create({
        data: {
          ...scope,
          status: "PROCESSING",
          priceId: price.id,
          currency: price.currency,
          amountMinor: price.amountMinor,
          method: data.method,
          emailCipher: new Uint8Array(seal(data.email)),
          entitlementId: entitlement?.id,
        },
        include: orderDetails,
      });
      return { order } as const;
    });
    const order = reservation.existing ?? reservation.order;
    if (reservation.existing) {
      const view = this.replay(order, data);
      if (!canResume(order)) return view;
    }
    // Claim each reference under the order lock before contacting the provider.
    // Replays can resume after a pre-submission crash. An ambiguous attempt must reconcile first.
    for (const provider of providers) {
      let planCode: string | undefined;
      if (
        (order.entitlementId || provider.recurringStrategy==='provider-managed') &&
        provider.recurringStrategy !== "merchant-token"
      ) {
        const plan = await this.db.providerPlan.findFirst({
          where: {
            priceId: order.priceId,
            environment: mode,
            source: provider.source,
          },
        });
        if (!plan) continue;
        planCode = plan.planCode;
        try {
          await this.router.run(provider, () =>
            provider.verifyPlan({
              planCode: plan.planCode,
              amountMinor: order.amountMinor,
              currency: order.currency,
              intervalMonths: order.price.product.intervalMonths??0,
            }),
          );
        } catch {
          continue;
        } // A read-only plan lookup cannot create a charge.
      }
      const reference = randomUUID();
      const attempt = await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM payment_orders WHERE id = ${order.id}::uuid FOR UPDATE`;
        const current = await tx.paymentOrder.findUniqueOrThrow({
          where: { id: order.id },
          include: { attempts: true },
        });
        if (
          current.status !== "PROCESSING" ||
          current.attempts.some(
            (a) => a.state !== "FAILED" || a.source === provider.source,
          )
        )
          return null;
        const a = await tx.paymentAttempt.create({
          data: {
            orderId: order.id,
            environment: mode,
            source: provider.source,
            providerReference: reference,
            idempotencyKey: reference,
          },
        });
        if (order.entitlementId) {
          await tx.paymentOrder.update({
            where: { id: order.id },
            data: { planCode: planCode ?? null },
          });
          await tx.entitlement.update({
            where: { id: order.entitlementId },
            data: { source: provider.source },
          });
        }
        return a;
      });
      if (!attempt) continue;
      let checkout;
      try {
        checkout = await this.router.run(provider, () =>
          provider.createCheckout({
            reference,
            email: data.email,
            amountMinor: order.amountMinor,
            currency: order.currency,
            method: data.method,
            planCode,
            metadata: { orderId: order.id, memberId },
          }),
        );
        if (checkout.reference !== reference)
          throw new Error("Unexpected checkout reference");
      } catch (error) {
        const definitive = error instanceof ProviderError && !error.ambiguous;
        await this.db.paymentAttempt.updateMany({
          where: { id: attempt.id, state: "STARTED" },
          data: { state: definitive ? "FAILED" : "UNKNOWN" },
        });
        if (definitive) continue;
        throw new ServiceUnavailableException({
          message:
            "Checkout requires reconciliation. Reuse the same request key.",
          orderId: order.id,
        });
      }
      await this.db.paymentAttempt.updateMany({
        where: { id: attempt.id, state: "STARTED" },
        data: {
          state: "READY",
          ...(checkout.providerReference?{providerReference:checkout.providerReference}:{}),
          checkoutCipher: new Uint8Array(seal(checkout.url)),
        },
      });
      return this.get(memberId, order.id);
    }
    const failed = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payment_orders WHERE id = ${order.id}::uuid FOR UPDATE`;
      const current = await tx.paymentOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { attempts: true },
      });
      if (
        current.status !== "PROCESSING" ||
        current.attempts.some((a) => a.state !== "FAILED")
      )
        return false;
      await tx.paymentOrder.update({
        where: { id: order.id },
        data: { status: "FAILED" },
      });
      if (order.entitlementId)
        await tx.entitlement.updateMany({
          where: { id: order.entitlementId, state: "PENDING" },
          data: { state: "REVOKED", autoRenews: false },
        });
      return true;
    });
    if (!failed) return this.get(memberId, order.id);
    throw new ServiceUnavailableException({
      message: "No provider could prepare checkout",
      orderId: order.id,
    });
  }

  async refund(actorId: string, orderId: string, body: unknown) {
    const data = input(refundSchema, body);
    const mode = environment();
    const reserved = await this.serial(async (tx) => {
      const order = await tx.paymentOrder.findFirst({
        where: { id: orderId, environment: mode },
        include: orderDetails,
      });
      if (!order) throw new NotFoundException("Order unavailable");
      const previous = await tx.billingAdjustment.findFirst({
        where: { orderId, environment: mode, requestKey: data.requestKey },
      });
      if (previous) {
        if (previous.amountMinor !== data.amountMinor)
          throw new ConflictException("This refund key has a different amount");
        return { previous } as const;
      }
      const attempt = order.attempts.find((a) => a.state === "SUCCEEDED");
      if (
        !["PAID", "PARTIALLY_REFUNDED"].includes(order.status) ||
        !attempt?.providerReference
      )
        throw new ConflictException("Order cannot be refunded");
      const refunds = await tx.billingAdjustment.aggregate({
        where: {
          orderId,
          kind: "REFUND",
          status: { notIn: ["FAILED", "failed"] },
        },
        _sum: { amountMinor: true },
      });
      if (
        data.amountMinor + (refunds._sum.amountMinor ?? 0n) >
        order.amountMinor
      )
        throw new ConflictException("Refund exceeds remaining amount");
      const id = randomUUID();
      const adjustment = await tx.billingAdjustment.create({
        data: {
          id,
          orderId,
          source: attempt.source,
          environment: mode,
          amountMinor: data.amountMinor,
          currency: order.currency,
          kind: "REFUND",
          providerRef: "pending:" + id,
          requestKey: data.requestKey,
          status: "SUBMITTING",
        },
      });
      await tx.accessAudit.create({
        data: {
          actorId,
          action: "billing.refund.request",
          targetType: "billing_adjustment",
          targetId: id,
          requestId: data.requestKey,
        },
      });
      return { adjustment, reference: attempt.providerReference } as const;
    });
    if (reserved.previous)
      return { id: reserved.previous.id, status: reserved.previous.status };
    const adjustment = reserved.adjustment;
    const provider = this.router.get(adjustment.source);
    let refund;
    try {
      refund = await this.router.run(provider, () =>
        provider.refund({
          reference: reserved.reference,
          amountMinor: data.amountMinor,
          currency: adjustment.currency,
        }),
      );
    } catch (error) {
      const definitive = error instanceof ProviderError && !error.ambiguous;
      await this.db.billingAdjustment.update({
        where: { id: adjustment.id },
        data: { status: definitive ? "FAILED" : "UNKNOWN" },
      });
      throw new ServiceUnavailableException({
        message: "Check refund status before retrying",
        id: adjustment.id,
      });
    }
    const row = await this.db.billingAdjustment.update({
      where: { id: adjustment.id },
      data: { providerRef: refund.id, status: refund.status },
    });
    return { id: row.id, status: row.status };
  }

  async cancel(actorId: string, entitlementId: string, staff: boolean) {
    const entitlement = await this.db.entitlement.findFirst({
      where: {
        id: entitlementId,
        environment: environment(),
        ...(!staff && { memberId: actorId }),
      },
    });
    if (!entitlement) throw new NotFoundException("Subscription unavailable");
    if (!entitlement.autoRenews) return { autoRenews: false };
    if (
      entitlement.source === "WEB_FLUTTERWAVE" &&
      !entitlement.subscriptionReference
    ) {
      await this.db.entitlement.update({
        where: { id: entitlement.id },
        data: { autoRenews: false },
      });
      return { autoRenews: false };
    }
    if (!entitlement.subscriptionReference)
      throw new ConflictException("Subscription reference is pending");
    const provider = this.router.get(entitlement.source);
    await this.router.run(provider, () =>
      provider.cancelSubscription({ code: entitlement.subscriptionReference! }),
    );
    await this.db.$transaction([
      this.db.entitlement.update({
        where: { id: entitlement.id },
        data: { autoRenews: false },
      }),
      this.db.accessAudit.create({
        data: {
          actorId,
          action: "billing.subscription.cancel",
          targetType: "entitlement",
          targetId: entitlement.id,
          requestId: randomUUID(),
        },
      }),
    ]);
    return { autoRenews: false };
  }
}

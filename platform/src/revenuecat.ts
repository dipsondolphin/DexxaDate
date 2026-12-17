import {
  Injectable,
  ConflictException,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma, PurchaseSource } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { Database } from "./database";
import { EntitlementService } from "./entitlements";
import { RevenueCatApi, StoreEvent } from "./revenuecat-api";
import { billingEnvironment } from "./billing-events.policy";
import { seal, open } from "./billing-crypto";

function storeSource(store: unknown): "APPLE" | "GOOGLE" | undefined {
  return store === "app_store" || store === "APP_STORE"
    ? "APPLE"
    : store === "play_store" || store === "PLAY_STORE"
      ? "GOOGLE"
      : undefined;
}
function date(value: unknown): Date {
  if (typeof value !== "string") throw Error("Missing store period");
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed)) throw Error("Invalid store period");
  return parsed;
}
@Injectable()
export class RevenueCatService {
  private polling = false;
  constructor(
    private db: Database,
    private entitlements: EntitlementService,
    private api: RevenueCatApi,
  ) {}
  async accept(raw: Buffer, authorization: string, signature: string) {
    let event: StoreEvent;
    try {
      event = this.api.event(raw, authorization, signature);
    } catch {
      throw new UnauthorizedException("Invalid store delivery");
    }
    const environment = billingEnvironment();
    const id = randomUUID();
    // Strip customer attributes and payment data. Store only the reconciliation instructions.
    await this.db.$transaction(async (tx) => {
      const saved = await tx.webhookEvent.createMany({
        data: [
          {
            id,
            environment,
            provider: "REVENUECAT",
            eventId: event.id,
            eventType: event.type,
            payloadCipher: seal(JSON.stringify(event)),
            keyVersion: "v1",
          },
        ],
        skipDuplicates: true,
      });
      if (saved.count)
        await tx.billingOutbox.create({
          data: { jobKey: "store-" + id, jobType: "WEBHOOK", eventId: id },
        });
      await tx.storeCustomer.upsert({
        where: {
          memberId_environment: { memberId: event.app_user_id, environment },
        },
        create: { memberId: event.app_user_id, environment },
        update: {},
      });
    });
  }
  async handleEvent(id: string) {
    const event = await this.db.webhookEvent.findFirstOrThrow({
      where: { id, provider: "REVENUECAT", environment: billingEnvironment() },
    });
    const payload = JSON.parse(open(event.payloadCipher)) as StoreEvent;
    await this.reconcile(payload.app_user_id, payload);
    await this.db.webhookEvent.update({
      where: { id },
      data: { processedAt: new Date() },
    });
  }
  async reconcile(memberId: string, event?: StoreEvent) {
    const environment = billingEnvironment();
    const snapshot = await this.api.subscriber(memberId);
    const now = new Date(),
      snapshotAt = new Date(snapshot.request_date_ms);
    if (Math.abs(Date.now() - +snapshotAt) > 300000)
      throw Error("Stale RevenueCat snapshot");
    return this.db.$transaction(
      async (tx) => {
        await this.entitlements.lock(tx, memberId, environment);
        const customer = await tx.storeCustomer.upsert({
          where: { memberId_environment: { memberId, environment } },
          create: { memberId, environment },
          update: {},
        });
        const eventSource = storeSource(event?.store);
        const refund =
          event &&
          (event.type === "REFUND" ||
            (event.type === "CANCELLATION" &&
              event.cancel_reason === "CUSTOMER_SUPPORT"));
        if (refund && eventSource && event.transaction_id) {
          let purchase = await tx.storePurchase.findUnique({
            where: {
              environment_source_transactionId: {
                environment,
                source: eventSource,
                transactionId: event.transaction_id,
              },
            },
          });
          if (purchase && purchase.memberId !== memberId)
            throw Error("Store ownership conflict");
          if (!purchase && event.product_id && event.purchased_at_ms) {
            const binding = await tx.storeProduct.findUnique({
              where: {
                appId_environment_source_productId: {
                  appId: event.app_id,
                  environment,
                  source: eventSource,
                  productId: event.product_id,
                },
              },
            });
            if (!binding) throw Error("Unknown refunded store product");
            purchase = await tx.storePurchase.create({
              data: {
                memberId,
                environment,
                source: eventSource,
                appId: event.app_id,
                transactionId: event.transaction_id,
                productId: event.product_id,
                sku: binding.sku,
                state: "REFUNDED",
                purchasedAt: new Date(event.purchased_at_ms),
              },
            });
          }

          if (purchase) {
            await tx.storePurchase.update({
              where: { id: purchase.id },
              data: { state: "REFUNDED" },
            });
            const product = await tx.product.findUniqueOrThrow({
              where: { sku: purchase.sku },
            });
            if (
              product.kind === "CONSUMABLE" &&
              product.creditKind &&
              (await tx.creditLedger.count({
                where: {
                  memberId,
                  environment,
                  effectKey: "store-purchase-" + purchase.id,
                },
              }))
            )
              await tx.creditLedger.createMany({
                data: [
                  {
                    memberId,
                    environment,
                    source: eventSource,
                    creditKind: product.creditKind,
                    delta: -BigInt(product.units),
                    reason: "STORE_REFUND",
                    effectKey: "store-refund-" + purchase.id,
                  },
                ],
                skipDuplicates: true,
              });
          }
        }
        if (customer.lastSnapshotAt && customer.lastSnapshotAt > snapshotAt)
          return;
        const bindings = await tx.storeProduct.findMany({
          where: { environment },
          include: { product: true },
        });
        const mapping = (source: PurchaseSource, productId: string) => {
          const matches = bindings.filter(
            (b) => b.source === source && b.productId === productId,
          );
          if (matches.length !== 1)
            throw Error("Store product mapping requires review");
          return matches[0];
        };
        const subscriptions = snapshot.subscriber.subscriptions ?? {};
        const active: Array<{
          source: "APPLE" | "GOOGLE";
          productId: string;
          sku: string;
          start: Date;
          end: Date;
          grace: Date | null;
          renew: boolean;
          reference: string;
        }> = [];
        for (const [productId, value] of Object.entries(subscriptions)) {
          const item = value as Record<string, any>;
          const source = storeSource(item.store);
          if (!source || item.is_sandbox !== (environment === "SANDBOX"))
            continue;
          const binding = mapping(source, productId);
          if (
            binding.product.kind !== "SUBSCRIPTION" ||
            item.ownership_type === "FAMILY_SHARED"
          )
            continue;
          const start = date(item.purchase_date),
            end = date(item.expires_date);
          if (end <= start) throw Error("Invalid subscription period");
          const grace = item.grace_period_expires_date
            ? date(item.grace_period_expires_date)
            : null;
          const transactionId = String(item.store_transaction_id ?? "");
          if (!transactionId || transactionId.length > 255)
            throw Error("Missing store transaction");
          const key = { environment, source, transactionId };
          const prior = await tx.storePurchase.findUnique({
            where: { environment_source_transactionId: key },
          });
          if (prior && prior.memberId !== memberId)
            throw Error("Store transaction already belongs to another member");
          const refunded =
            Boolean(item.refunded_at) || prior?.state === "REFUNDED";
          await tx.storePurchase.upsert({
            where: { environment_source_transactionId: key },
            create: {
              ...key,
              appId: binding.appId,
              memberId,
              productId,
              sku: binding.sku,
              state: refunded ? "REFUNDED" : "VERIFIED",
              purchasedAt: start,
              expiresAt: end,
            },
            update: {
              state: refunded ? "REFUNDED" : "VERIFIED",
              expiresAt: end,
            },
          });
          if (!refunded && start<=now && (end > now || (grace && grace > now)))
            active.push({
              source,
              productId,
              sku: binding.sku,
              start,
              end,
              grace,
              renew: !item.unsubscribe_detected_at,
              reference: "rc:" + memberId + ":" + source + ":" + productId,
            });
        }
        const current = await tx.entitlement.findFirst({
          where: {
            memberId,
            environment,
            state: { in: ["PENDING", "ACTIVE", "GRACE", "SUSPENDED"] },
          },
        });
        let reviewRequired=false;
        if (
          active.length > 1 ||
          (active.length === 1 &&
            current &&
            (!["APPLE", "GOOGLE"].includes(current.source) ||
              current.state === "SUSPENDED" ||
              (current.state === "PENDING" &&
                (current.source !== active[0].source ||
                  current.sku !== active[0].sku))))
        ) {
          if (
            !(await tx.trustReviewCase.findFirst({
              where: {
                memberId,
                reasonCode: "OVERLAPPING_STORE_SUBSCRIPTIONS",
                status: "OPEN",
              },
            }))
          )
            await tx.trustReviewCase.create({
              data: {
                kind: "RISK_REVIEW",
                memberId,
                reasonCode: "OVERLAPPING_STORE_SUBSCRIPTIONS",
              },
            });
          await tx.storeCustomer.update({
            where: { memberId_environment: { memberId, environment } },
            data: { nextCheckAt: new Date(Date.now() + 3600000) },
          });
          reviewRequired=true;
        }
        if (!reviewRequired && active.length === 1) {
          const a = active[0];
          const data = {
            sku: a.sku,
            source: a.source,
            subscriptionReference: a.reference,
            state: a.end > now ? ("ACTIVE" as const) : ("GRACE" as const),
            periodStart: a.start,
            periodEnd: a.end,
            graceUntil: a.grace,
            autoRenews: a.renew,
            lastProviderEventAt: snapshotAt,
          };
          const bound=await tx.entitlement.findUnique({where:{environment_source_subscriptionReference:{
            environment,source:a.source,subscriptionReference:a.reference}}});
          if(bound&&bound.memberId!==memberId)throw Error('Subscription ownership conflict');
          if(bound&&current&&bound.id!==current.id){
            await tx.entitlement.update({where:{id:current.id},data:{state:current.state==='PENDING'?'REVOKED':'EXPIRED',autoRenews:false}});
          }
          const target=bound??current;
          if(target)await tx.entitlement.update({where:{id:target.id},data});
          else await tx.entitlement.create({data:{memberId,environment,...data}});
        } else if (!reviewRequired) {
          await tx.entitlement.updateMany({
            where: {
              memberId,
              environment,
              source: { in: ["APPLE", "GOOGLE"] },
              state: { in: ["ACTIVE", "GRACE"] },
            },
            data: {
              state: "EXPIRED",
              autoRenews: false,
              lastProviderEventAt: snapshotAt,
            },
          });
        }
        for (const [productId, values] of Object.entries(
          snapshot.subscriber.non_subscriptions ?? {},
        )) {
          if (!Array.isArray(values))
            throw Error("Invalid non-subscription snapshot");
          for (const item of values) {
            const source = storeSource(item.store);
            if (!source || item.is_sandbox !== (environment === "SANDBOX"))
              continue;
            const binding = mapping(source, productId);
            if (
              binding.product.kind !== "CONSUMABLE" ||
              !binding.product.creditKind
            )
              continue;
            const transactionId = String(item.store_transaction_id ?? "");
            if (!transactionId || transactionId.length > 255)
              throw Error("Missing consumable store transaction");
            const key = { environment, source, transactionId };
            const prior = await tx.storePurchase.findUnique({
              where: { environment_source_transactionId: key },
            });
            if (prior && prior.memberId !== memberId)
              throw Error("Consumable ownership conflict");
            if (prior?.state === "REFUNDED") continue;
            const purchase = await tx.storePurchase.upsert({
              where: { environment_source_transactionId: key },
              create: {
                ...key,
                appId: binding.appId,
                memberId,
                productId,
                sku: binding.sku,
                state: "VERIFIED",
                purchasedAt: date(item.purchase_date),
              },
              update: {},
            });
            await tx.creditLedger.createMany({
              data: [
                {
                  memberId,
                  environment,
                  source,
                  creditKind: binding.product.creditKind,
                  delta: BigInt(binding.product.units),
                  reason: "STORE_PURCHASE",
                  effectKey: "store-purchase-" + purchase.id,
                },
              ],
              skipDuplicates: true,
            });
          }
        }
        await tx.storeCustomer.update({
          where: { memberId_environment: { memberId, environment } },
          data: {
            lastSnapshotAt: snapshotAt,
            nextCheckAt: new Date(Date.now() + 3600000),
          },
        });
        return reviewRequired?{reviewRequired:true}:{synchronized:true};
      },
      { timeout: 20000 },
    );
  }
  async releaseReservation(memberId: string, id: string) {
    await this.reconcile(memberId);
    return this.db.$transaction(async (tx) => {
      await this.entitlements.lock(tx, memberId, billingEnvironment());
      const released = await tx.entitlement.updateMany({
        where: {
          id,
          memberId,
          environment: billingEnvironment(),
          source: { in: ["APPLE", "GOOGLE"] },
          state: "PENDING",
          subscriptionReference: null,
        },
        data: { state: "REVOKED" },
      });
      if (!released.count)
        throw new ConflictException(
          "Reservation is already completed or unavailable",
        );
      return { released: true };
    });
  }
  async tick() {
    if (this.polling) return;
    this.polling = true;
    try {
      const members = await this.db.storeCustomer.findMany({
        where: {
          environment: billingEnvironment(),
          nextCheckAt: { lte: new Date() },
        },
        take: 20,
        orderBy: { nextCheckAt: "asc" },
      });
      for (const member of members) {
        try {
          await this.reconcile(member.memberId);
        } catch {
          await this.db.storeCustomer.update({
            where: {
              memberId_environment: {
                memberId: member.memberId,
                environment: member.environment,
              },
            },
            data: { nextCheckAt: new Date(Date.now() + 300000) },
          });
        }
      }
    } finally {
      this.polling = false;
    }
  }
}

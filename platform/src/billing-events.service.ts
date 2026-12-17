import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { Prisma, PurchaseSource } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { Database } from "./database";
import { ProviderRouter } from "./provider-router";
import { seal, open } from "./billing-crypto";
import {
  billingEnvironment,
  dunningPolicy,
  eventEvidence,
  Evidence,
  periodEnd,
} from "./billing-events.policy";

type Tx = Prisma.TransactionClient;
const webSources: PurchaseSource[] = ["WEB_PAYSTACK", "WEB_FLUTTERWAVE"];
const checkoutSources: PurchaseSource[]=[...webSources,'STRIPE','PADDLE'];
const withProduct = { price: { include: { product: true } } } as const;
type Order = Prisma.PaymentOrderGetPayload<{ include: typeof withProduct }>;
const conflict = () =>
  new ConflictException("Payment evidence requires review");

@Injectable()
export class BillingEventsService {
  constructor(
    private readonly db: Database,
    private readonly router: ProviderRouter,
  ) {}
  private adapter(source: PurchaseSource = "WEB_PAYSTACK") {
    return this.router.get(source);
  }

  async accept(
    raw: Buffer,
    signature: string,
    source: PurchaseSource = "WEB_PAYSTACK",
  ) {
    const mode = billingEnvironment();
    const adapter = this.adapter(source);
    let delivery;
    try {
      delivery = adapter.handleWebhook(raw, signature);
    } catch {
      throw new UnauthorizedException("Invalid signed delivery");
    }
    const evidence = eventEvidence(delivery.data);
    if (
      evidence.domain &&
      evidence.domain !== (mode === "LIVE" ? "live" : "test")
    )
      throw new BadRequestException("Wrong billing environment");
    const id = randomUUID();
    await this.db.$transaction(async (tx) => {
      const created = await tx.webhookEvent.createMany({
        data: [
          {
            id,
            environment: mode,
            provider: source === 'WEB_PAYSTACK'?'PAYSTACK':source==='WEB_FLUTTERWAVE'?'FLUTTERWAVE':source==='STRIPE'?'STRIPE':'PADDLE',
            eventId: delivery.eventId,
            eventType: delivery.eventType,
            payloadCipher: new Uint8Array(seal(JSON.stringify(evidence))),
            keyVersion: "v1",
          },
        ],
        skipDuplicates: true,
      });
      if (created.count)
        await tx.billingOutbox.create({
          data: { jobKey: "webhook-" + id, jobType: "WEBHOOK", eventId: id },
        });
    });
  }

  async replay(
    eventId: string,
    requestKey: string,
    reason: string,
    actorId: string,
  ) {
    return this.db.$transaction(async (tx) => {
      const event = await tx.webhookEvent.findFirst({
        where: {
          id: eventId,
          provider: { in: ["PAYSTACK", "FLUTTERWAVE", "REVENUECAT",'STRIPE','PADDLE'] },
          environment: billingEnvironment(),
        },
      });
      if (!event) throw new NotFoundException();
      await tx.webhookReplay.createMany({
        data: [{ eventId, actorId, reason, requestKey }],
        skipDuplicates: true,
      });
      const replay = await tx.webhookReplay.findUniqueOrThrow({
        where: { requestKey },
      });
      if (
        replay.actorId !== actorId ||
        replay.eventId !== eventId ||
        replay.reason !== reason
      )
        throw conflict();
      const jobKey = "replay-" + replay.id;
      const job = await tx.billingOutbox.upsert({
        where: { jobKey },
        create: { jobKey, jobType: "WEBHOOK", eventId },
        update: {},
      });
      return { replayId: replay.id, state: job.state };
    });
  }

  async verifyAndSettle(orderId: string): Promise<{ paid: boolean }> {
    const order = await this.db.paymentOrder.findFirstOrThrow({
      where: { id: orderId, environment: billingEnvironment() },
      include: withProduct,
    });
    if (order.status === "PAID") return { paid: true };
    if (
      ["DISPUTED", "PARTIALLY_REFUNDED", "REFUNDED", "CANCELLED"].includes(
        order.status,
      )
    )
      return { paid: false };
    const attempt = await this.db.paymentAttempt.findFirst({
      where: {
        orderId,
        source: { in: checkoutSources },
        state: { in: ["STARTED", "READY", "UNKNOWN", "SUCCEEDED"] },
      },
    });
    if (!attempt?.providerReference || !order.emailCipher)
      return { paid: false };
    const source = attempt.source;
    const adapter = this.adapter(source);
    const charge = await adapter.verify(attempt.providerReference);
    if (charge.status !== "success") return { paid: false };
    if (
      charge.reference !== attempt.providerReference ||
      charge.environment !== order.environment ||
      charge.amountMinor !== order.amountMinor ||
      charge.currency !== order.currency ||
      charge.metadata.orderId !== order.id ||
      charge.metadata.memberId !== order.memberId ||
      charge.email.toLowerCase() !== open(order.emailCipher).toLowerCase() ||
      !charge.paidAt ||
      (order.planCode && order.planCode !== charge.planCode)
    )
      throw conflict();
    const paidAt = charge.paidAt;
    await this.db.$transaction(async (tx) => {
      const claim = await tx.paymentOrder.updateMany({
        where: { id: orderId, status: { in: ["CREATED", "PROCESSING"] } },
        data: { status: "PAID" },
      });
      if (!claim.count) return;
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { state: "SUCCEEDED", providerTransactionId: charge.providerId },
      });
      const product = order.price.product;
      if (product.kind === "SUBSCRIPTION") {
        if (
          !order.entitlementId ||
          !product.intervalMonths ||
          !charge.customerCode ||
          (adapter.recurringStrategy !== "merchant-token" && !order.planCode) ||
          (adapter.recurringStrategy === "merchant-token" && !charge.reusable)
        )
          throw conflict();
        const authorization =
          charge.reusable && charge.authorizationCode
            ? await tx.billingAuthorization.create({
                data: {
                  memberId: order.memberId,
                  environment: order.environment,
                  source,
                  encryptedToken: new Uint8Array(
                    seal(charge.authorizationCode),
                  ),
                  keyVersion: "v1",
                  consentedAt: order.createdAt,
                },
              })
            : null;
        const managed=charge.managedSubscription;
        if(adapter.recurringStrategy==='provider-managed'&&(!managed||managed.environment!==order.environment||managed.planCode!==order.planCode||
          managed.customerCode!==charge.customerCode||managed.status!=='active'||managed.periodEnd<=new Date()||managed.periodStart>=managed.periodEnd))throw conflict();
        const update = await tx.entitlement.updateMany({
          where: {
            id: order.entitlementId,
            environment: order.environment,
            memberId: order.memberId,
            sku: order.price.sku,
            state: "PENDING",
          },
          data: {
            state: "ACTIVE",
            autoRenews: true,
            periodStart: managed?.periodStart??paidAt,
            periodEnd: managed?.periodEnd??periodEnd(paidAt, product.intervalMonths),
            subscriptionReference:managed?.id,
            customerCode: charge.customerCode,
            authorizationId: authorization?.id,
            lastProviderEventAt: paidAt,
          },
        });
        if (update.count !== 1) throw conflict();
      } else {
        if (!product.creditKind) throw conflict();
        await tx.creditLedger.create({
          data: {
            memberId: order.memberId,
            environment: order.environment,
            source,
            creditKind: product.creditKind,
            delta: BigInt(product.units),
            reason: "PURCHASE",
            effectKey: "purchase-" + orderId,
          },
        });
      }
    });
    return {
      paid:
        (
          await this.db.paymentOrder.findUniqueOrThrow({
            where: { id: orderId },
          })
        ).status === "PAID",
    };
  }

  async handleEvent(id: string) {
    const event = await this.db.webhookEvent.findFirstOrThrow({
      where: {
        id,
        environment: billingEnvironment(),
        provider: { in: ["PAYSTACK", "FLUTTERWAVE",'STRIPE','PADDLE'] },
      },
    });
    const source: PurchaseSource =
      event.provider==='STRIPE'?'STRIPE':event.provider==='PADDLE'?'PADDLE':event.provider === "FLUTTERWAVE" ? "WEB_FLUTTERWAVE" : "WEB_PAYSTACK";
    const evidence = JSON.parse(open(event.payloadCipher)) as Evidence;
    const type = event.eventType;
    if(source==='STRIPE'||source==='PADDLE'){
      await this.managedEvent(source,evidence,event.id);
      await this.db.webhookEvent.update({where:{id},data:{processedAt:new Date()}});return;
    }
    if (type === "charge.success" || type === "charge.completed") {
      if (!evidence.reference) throw conflict();
      const attempt = await this.db.paymentAttempt.findFirst({
        where: {
          source,
          environment: event.environment,
          providerReference: evidence.reference,
        },
      });
      // Native plan renewals use the signed invoice.update to validate both the subscription and billing period.
      if (attempt) await this.verifyAndSettle(attempt.orderId);
    } else if (
      type.startsWith("subscription.") &&
      [
        "subscription.create",
        "subscription.not_renew",
        "subscription.disable",
      ].includes(type)
    ) {
      await this.subscription(type, evidence, source);
    } else if (type === "invoice.payment_failed" || type === "invoice.update") {
      await this.invoice(type, evidence, source);
    } else if (
      type.startsWith("refund.") ||
      type.startsWith("charge.dispute.") ||
      type.startsWith("chargeback.")
    ) {
      await this.adjustment(type, evidence, source);
    }
    await this.db.webhookEvent.update({
      where: { id },
      data: { processedAt: new Date() },
    });
  }

  private async managedEvent(source:PurchaseSource,e:Evidence,eventId:string){
    if(e.reference){
      const attempt=await this.db.paymentAttempt.findFirst({where:{source,environment:billingEnvironment(),providerReference:e.reference}});
      if(attempt)await this.verifyAndSettle(attempt.orderId);
    }
    if(e.refundId||e.disputeId){
      await this.adjustment(e.refundId?'refund.updated':'charge.dispute.update',{id:e.refundId??e.disputeId} as Evidence,source);
    }
    if(!e.subscriptionCode)return;
    const adapter=this.adapter(source);
    if(!adapter.managedSubscription)throw conflict();
    const sub=await adapter.managedSubscription(e.subscriptionCode);
    const ent=await this.db.entitlement.findFirst({where:{source,environment:billingEnvironment(),subscriptionReference:sub.id}});
    if(!ent)return;
    if(ent.state==='REVOKED'||await this.db.paymentOrder.findFirst({where:{entitlementId:ent.id,status:{in:['DISPUTED','REFUNDED']}}}))return;
    const order=await this.db.paymentOrder.findFirst({where:{entitlementId:ent.id,status:'PAID'},orderBy:{createdAt:'asc'}});
    if(!order||sub.environment!==ent.environment||sub.customerCode!==ent.customerCode||sub.planCode!==order.planCode)throw conflict();
    // Re-fetching current provider state makes delayed and out-of-order deliveries harmless.
    // A dispute suspension is lifted only through the existing reviewed dispute workflow.
    const disputed=await this.db.paymentOrder.findFirst({where:{entitlementId:ent.id,status:'DISPUTED'}});
    if(disputed)return;
    const state=sub.status==='active'&&sub.periodEnd>new Date()?'ACTIVE':['past_due','paused','unpaid','incomplete','trialing'].includes(sub.status)?'SUSPENDED':sub.status==='canceled'&&sub.periodEnd>new Date()?'ACTIVE':'EXPIRED';
    await this.db.$transaction(async tx=>{
      await tx.entitlement.update({where:{id:ent.id},data:{state,autoRenews:sub.autoRenews,
        ...(state==='ACTIVE'?{periodStart:sub.periodStart,periodEnd:sub.periodEnd}:{}),lastProviderEventAt:new Date()}});
    });
  }

  private async subscription(
    type: string,
    e: Evidence,
    source: PurchaseSource,
  ) {
    if (!e.subscriptionCode) throw conflict();
    const adapter = this.adapter(source);
    if (!adapter.fetchSubscription) throw conflict();
    const sub = await adapter.fetchSubscription(e.subscriptionCode);
    if (sub.code !== e.subscriptionCode) throw conflict();
    const mode = billingEnvironment();
    let ent = await this.db.entitlement.findFirst({
      where: { environment: mode, source, subscriptionReference: sub.code },
    });
    if (!ent && type === "subscription.create") {
      const options = await this.db.entitlement.findMany({
        where: {
          source,
          environment: mode,
          customerCode: sub.customerCode,
          state: "ACTIVE",
          subscriptionReference: null,
        },
        take: 3,
      });
      const matches = [];
      for (const candidate of options) {
        const order = await this.db.paymentOrder.findFirst({
          where: {
            entitlementId: candidate.id,
            planCode: sub.planCode,
            status: "PAID",
          },
        });
        if (
          !order?.emailCipher ||
          open(order.emailCipher).toLowerCase() !== sub.email.toLowerCase()
        )
          continue;
        // A previous subscription under the same customer and plan must not bind to a new order.
        if (
          !sub.createdAt ||
          sub.createdAt.getTime() < order.createdAt.getTime() - 60_000 ||
          !candidate.periodStart ||
          Math.abs(sub.createdAt.getTime() - candidate.periodStart.getTime()) >
            300_000
        )
          continue;
        matches.push(candidate);
      }
      if (matches.length !== 1) throw conflict();
      const result = await this.db.entitlement.updateMany({
        where: { id: matches[0].id, subscriptionReference: null },
        data: { subscriptionReference: sub.code },
      });
      if (result.count !== 1) throw conflict();
      ent = matches[0];
    }
    if (!ent || ent.customerCode !== sub.customerCode) throw conflict();
    if (
      type !== "subscription.create" &&
      [
        "non-renewing",
        "completed",
        "complete",
        "cancelled",
        "disabled",
      ].includes(sub.status)
    ) {
      await this.db.entitlement.updateMany({
        where: { id: ent.id },
        data: { autoRenews: false },
      });
      await this.db.entitlement.updateMany({
        where: {
          id: ent.id,
          state: { in: ["ACTIVE", "GRACE"] },
          periodEnd: { lte: new Date() },
        },
        data: { state: "EXPIRED" },
      });
    }
  }

  private async invoice(type: string, e: Evidence, source: PurchaseSource) {
    if (type === "invoice.update" && !e.paid) return;
    if (
      !e.subscriptionCode ||
      !e.invoice ||
      !e.periodStart ||
      !e.periodEnd ||
      !e.amount
    )
      throw conflict();
    const start = new Date(e.periodStart),
      end = new Date(e.periodEnd);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      end <= start
    )
      throw conflict();
    const mode = billingEnvironment();
    const ent = await this.db.entitlement.findFirstOrThrow({
      where: {
        environment: mode,
        source,
        subscriptionReference: e.subscriptionCode,
      },
    });
    const order = await this.db.paymentOrder.findFirstOrThrow({
      where: { entitlementId: ent.id, status: "PAID" },
      include: withProduct,
    });
    if (
      order.amountMinor.toString() !== e.amount ||
      !order.emailCipher ||
      !order.price.product.intervalMonths ||
      end.getTime() >
        periodEnd(start, order.price.product.intervalMonths).getTime() +
          86_400_000
    )
      throw conflict();
    if (type === "invoice.update") {
      if (!e.transactionReference) throw conflict();
      const charge = await this.adapter(source).verify(e.transactionReference);
      if (
        charge.status !== "success" ||
        charge.environment !== mode ||
        charge.reference !== e.transactionReference ||
        charge.amountMinor !== order.amountMinor ||
        charge.currency !== order.currency ||
        charge.customerCode !== ent.customerCode ||
        charge.email.toLowerCase() !== open(order.emailCipher).toLowerCase() ||
        (charge.planCode && charge.planCode !== order.planCode)
      )
        throw conflict();
    }
    await this.db.$transaction(
      async (tx) => {
        const cycle = await tx.billingCycle.upsert({
          where: {
            entitlementId_invoiceCode: {
              entitlementId: ent.id,
              invoiceCode: e.invoice!,
            },
          },
          create: {
            environment: mode,
            entitlementId: ent.id,
            invoiceCode: e.invoice!,
            cycleStart: start,
            cycleEnd: end,
            amountMinor: order.amountMinor,
            currency: order.currency,
            status: "OPEN",
          },
          update: {},
        });
        if (+cycle.cycleStart !== +start || +cycle.cycleEnd !== +end)
          throw conflict();
        if (cycle.status === "PAID") return;
        if (type === "invoice.update") {
          await this.payCycle(tx, cycle, e.transactionReference!);
        } else if (start <= new Date() && end > new Date()) {
          const { hours, grace } = dunningPolicy();
          const until = new Date(Math.min(+end, +start + grace * 3_600_000));
          const active = await tx.entitlement.updateMany({
            where: {
              id: ent.id,
              autoRenews: true,
              state: { in: ["ACTIVE", "GRACE"] },
              periodEnd: { lte: new Date(+start + 86_400_000) },
            },
            data: { state: "GRACE", graceUntil: until },
          });
          if (!active.count) return;
          await tx.dunningAttempt.createMany({
            data: hours.map((h, i) => ({
              entitlementId: ent.id,
              cycle: start,
              attempt: i + 1,
              dueAt: new Date(+start + h * 3_600_000),
            })),
            skipDuplicates: true,
          });
          await this.remind(tx, order, cycle.id, "PAYMENT_FAILED");
        }
      },
      { isolationLevel: "Serializable" },
    );
  }

  private async payCycle(
    tx: Tx,
    cycle: {
      id: string;
      entitlementId: string;
      cycleStart: Date;
      cycleEnd: Date;
    },
    reference: string,
  ) {
    await tx.billingCycle.update({
      where: { id: cycle.id },
      data: { status: "PAID", paidReference: reference },
    });
    await tx.entitlement.updateMany({
      where: {
        id: cycle.entitlementId,
        state: { in: ["ACTIVE", "GRACE", "EXPIRED"] },
        periodEnd: { lt: cycle.cycleEnd },
      },
      data: {
        state: "ACTIVE",
        periodStart: cycle.cycleStart,
        periodEnd: cycle.cycleEnd,
        graceUntil: null,
      },
    });
    await tx.dunningAttempt.updateMany({
      where: {
        entitlementId: cycle.entitlementId,
        cycle: cycle.cycleStart,
        state: { in: ["PENDING", "RUNNING", "RETRY"] },
      },
      data: { state: "DONE" },
    });
  }

  private async remind(tx: Tx, order: Order, key: string, messageType: string) {
    if (!order.entitlementId) throw conflict();
    await tx.billingReminder.createMany({
      data: ["EMAIL", "PUSH"].map((channel) => ({
        memberId: order.memberId,
        entitlementId: order.entitlementId!,
        dueAt: new Date(),
        channel,
        messageType,
        effectKey: key + "-" + channel + "-" + messageType,
      })),
      skipDuplicates: true,
    });
  }

  async reconcileAdjustments(){
    const rows=await this.db.billingAdjustment.findMany({where:{environment:billingEnvironment(),source:{in:webSources},
      nextCheckAt:{lte:new Date()},status:{notIn:['FAILED','failed','SUBMITTING','UNKNOWN']},
      order:{status:{in:['PAID','PARTIALLY_REFUNDED','DISPUTED']}}},orderBy:{nextCheckAt:'asc'},take:20});
    for(const row of rows){
      if(row.providerRef.startsWith('pending:'))continue;
      try{
        await this.adjustment(row.kind==='REFUND'?'refund.updated':'charge.dispute.update',{id:row.providerRef} as Evidence,row.source);
        const updated=await this.db.billingAdjustment.findUniqueOrThrow({where:{id:row.id}});
        const terminal=['processed','won','lost','reversed','accepted'].includes(updated.status);
        await this.db.billingAdjustment.update({where:{id:row.id},data:{nextCheckAt:new Date(Date.now()+(terminal?3600000:60000))}});
      }catch{
        await this.db.billingAdjustment.update({where:{id:row.id},data:{nextCheckAt:new Date(Date.now()+300000)}});
      }
    }
  }

  private async adjustment(type: string, e: Evidence, source: PurchaseSource) {
    if (!e.id) throw conflict();
    const provider = this.adapter(source);
    const isRefund = type.startsWith("refund.");
    const result = isRefund
      ? await provider.fetchRefund(e.id)
      : await provider.fetchDispute(e.id);
    const mode = billingEnvironment();
    const matched = await this.db.paymentAttempt.findFirst({
      where: {
        source,
        environment: mode,
        providerTransactionId: result.providerId,
        state: "SUCCEEDED",
      },
      include: { order: true },
    });
    if (
      !matched ||
      matched.order.currency !== result.currency ||
      result.amountMinor > matched.order.amountMinor
    )
      throw conflict();
    const order = matched.order;
    await this.db.$transaction(
      async (tx) => {
        const recordedAdjustment=await tx.billingAdjustment.upsert({
          where: {
            environment_source_kind_providerRef: {
              environment: mode,
              source,
              kind: isRefund ? "REFUND" : "DISPUTE",
              providerRef: result.id,
            },
          },
          create: {
            orderId: order.id,
            environment: mode,
            source,
            kind: isRefund ? "REFUND" : "DISPUTE",
            providerRef: result.id,
            amountMinor: result.amountMinor,
            currency: result.currency,
            status: result.status,
          },
          update: { status: result.status },
        });
        if (!isRefund) {
          await tx.trustRiskSignal.createMany({data:[{memberId:order.memberId,kind:'CHARGEBACK',sourceEventId:recordedAdjustment.id,score:60,policyVersion:'billing-v1',expiresAt:new Date(Date.now()+180*86400000)}],skipDuplicates:true});
          await this.reverseCredits(
            tx,
            order.id,
            order.memberId,
            order.priceId,
            mode,
            source,
          );
          await tx.paymentOrder.update({
            where: { id: order.id },
            data: { status: "DISPUTED" },
          });
          if (order.entitlementId)
            await tx.entitlement.update({
              where: { id: order.entitlementId },
              data: { state: "SUSPENDED" },
            });
        } else if (result.status === "processed") {
          const total = await tx.billingAdjustment.aggregate({
            where: { orderId: order.id, kind: "REFUND", status: "processed" },
            _sum: { amountMinor: true },
          });
          const full = (total._sum.amountMinor ?? 0n) >= order.amountMinor;
          await tx.paymentOrder.update({
            where: { id: order.id },
            data: { status: full ? "REFUNDED" : "PARTIALLY_REFUNDED" },
          });
          if (full)
            await this.reverseCredits(
              tx,
              order.id,
              order.memberId,
              order.priceId,
              mode,
              source,
            );
          if (full && order.entitlementId)
            await tx.entitlement.update({
              where: { id: order.entitlementId },
              data: { state: "REVOKED", autoRenews: false },
            });
        }
      },
      { isolationLevel: "Serializable" },
    );
  }

  private async reverseCredits(
    tx: Tx,
    orderId: string,
    memberId: string,
    priceId: string,
    environment: "SANDBOX" | "LIVE",
    source: PurchaseSource,
  ) {
    const price = await tx.priceCatalog.findUniqueOrThrow({
      where: { id: priceId },
      include: { product: true },
    });
    if (price.product.kind === "CONSUMABLE" && price.product.creditKind) {
      await tx.creditLedger.createMany({
        data: [
          {
            memberId,
            environment,
            source,
            creditKind: price.product.creditKind,
            delta: -BigInt(price.product.units),
            reason: "PAYMENT_REVERSAL",
            effectKey: "reversal-" + orderId,
          },
        ],
        skipDuplicates: true,
      });
    }
  }

  private async scheduleTokenRenewals() {
    const expired = await this.db.entitlement.findMany({
      where: {
        environment: billingEnvironment(),
        source: "WEB_FLUTTERWAVE",
        state: "ACTIVE",
        autoRenews: true,
        periodEnd: { lte: new Date() },
      },
      take: 50,
    });
    for (const ent of expired) {
      await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM entitlements WHERE id = ${ent.id}::uuid FOR UPDATE`;
        const current = await tx.entitlement.findUniqueOrThrow({
          where: { id: ent.id },
          include: { product: true },
        });
        if (
          current.state !== "ACTIVE" ||
          !current.autoRenews ||
          !current.periodEnd ||
          !current.product.intervalMonths
        )
          return;
        const order = await tx.paymentOrder.findFirstOrThrow({
          where: { entitlementId: ent.id, status: "PAID" },
        });
        const start = current.periodEnd,
          end = periodEnd(start, current.product.intervalMonths);
        const { hours, grace } = dunningPolicy();
        const cycle = await tx.billingCycle.upsert({
          where: {
            entitlementId_cycleStart: {
              entitlementId: ent.id,
              cycleStart: start,
            },
          },
          create: {
            entitlementId: ent.id,
            environment: ent.environment,
            invoiceCode: "merchant-" + start.toISOString(),
            cycleStart: start,
            cycleEnd: end,
            status: "OPEN",
            amountMinor: order.amountMinor,
            currency: order.currency,
          },
          update: {},
        });
        await tx.entitlement.update({
          where: { id: ent.id },
          data: {
            state: "GRACE",
            graceUntil: new Date(Math.min(+end, +start + grace * 3600000)),
          },
        });
        await tx.dunningAttempt.createMany({
          data: [0, ...hours].map((h, i) => ({
            entitlementId: ent.id,
            cycle: start,
            attempt: i + 1,
            dueAt: new Date(+start + h * 3600000),
          })),
          skipDuplicates: true,
        });
      });
    }
  }

  async processDunning() {
    const mode = billingEnvironment();
    await this.scheduleTokenRenewals();
    const due = await this.db.dunningAttempt.findMany({
      where: {
        dueAt: { lte: new Date() },
        state: { in: ["PENDING", "RUNNING", "RETRY"] },
        entitlement: {
          environment: mode,
          source: { in: webSources },
          state: "GRACE",
          autoRenews: true,
        },
      },
      orderBy: [{ cycle: "asc" }, { attempt: "asc" }],
      take: 20,
    });
    for (const retry of due) {
      const cycle = await this.db.billingCycle.findFirst({
        where: {
          entitlementId: retry.entitlementId,
          cycleStart: retry.cycle,
          status: "OPEN",
        },
      });
      const ent = await this.db.entitlement.findUniqueOrThrow({
        where: { id: retry.entitlementId },
        include: { authorization: true },
      });
      if (
        !cycle ||
        !ent.authorization ||
        ent.authorization.revokedAt ||
        !ent.graceUntil ||
        ent.graceUntil <= new Date()
      )
        continue;
      const order = await this.db.paymentOrder.findFirst({
        where: { entitlementId: ent.id, status: "PAID" },
        include: withProduct,
      });
      if (!order?.emailCipher) continue;
      let charge;
      if (retry.state === "PENDING") {
        const acquired = await this.db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM entitlements WHERE id = ${ent.id}::uuid FOR UPDATE`;
          const refreshed=await tx.entitlement.findUnique({where:{id:ent.id},include:{authorization:true}});
          if(!refreshed?.autoRenews||refreshed.state!=='GRACE'||!refreshed.authorization||refreshed.authorization.revokedAt)return false;
          if (
            await tx.dunningAttempt.count({
              where: {
                entitlementId: ent.id,
                cycle: retry.cycle,
                attempt: { lt: retry.attempt },
                state: { in: ["PENDING", "RUNNING", "RETRY"] },
              },
            })
          )
            return false;
          const claim = await tx.dunningAttempt.updateMany({
            where: { id: retry.id, state: "PENDING" },
            data: { state: "RUNNING" },
          });
          return claim.count === 1;
        });
        if (!acquired) continue;
        try {
          charge = await this.adapter(ent.source).chargeAuthorization({
            reference: retry.id,
            email: open(order.emailCipher),
            amountMinor: cycle.amountMinor,
            currency: cycle.currency,
            authorizationCode: open(ent.authorization.encryptedToken),
            metadata: { orderId: order.id, memberId: order.memberId },
          });
        } catch {
          continue;
        }
      } else {
        try {
          charge = await this.adapter(ent.source).verify(retry.id);
        } catch {
          continue;
        }
      }
      if (
        charge.reference !== retry.id ||
        charge.environment !== mode ||
        charge.amountMinor !== cycle.amountMinor ||
        charge.currency !== cycle.currency ||
        charge.customerCode !== ent.customerCode ||
        charge.email.toLowerCase() !== open(order.emailCipher).toLowerCase()
      )
        continue;
      if (charge.status === "success") {
        await this.db.$transaction(
          async (tx) => {
            await this.payCycle(tx, cycle, retry.id);
            await this.remind(tx, order, cycle.id, "PAYMENT_RECOVERED");
          },
          { isolationLevel: "Serializable" },
        );
      } else if (["failed", "abandoned"].includes(charge.status)) {
        await this.db.$transaction(async (tx) => {
          await tx.dunningAttempt.update({
            where: { id: retry.id },
            data: { state: "DONE" },
          });
          await this.remind(tx, order, retry.id, "PAYMENT_RETRY_FAILED");
        });
        const remaining = await this.db.dunningAttempt.count({
          where: {
            entitlementId: ent.id,
            cycle: retry.cycle,
            attempt: { gt: retry.attempt },
            state: { in: ["PENDING", "RUNNING", "RETRY"] },
          },
        });
        if (!remaining) {
          if (ent.source === "WEB_FLUTTERWAVE") {
            await this.db.entitlement.updateMany({
              where: { id: ent.id, state: "GRACE" },
              data: { autoRenews: false },
            });
          } else if (ent.subscriptionReference) {
            try {
              await this.adapter(ent.source).cancelSubscription({
                code: ent.subscriptionReference,
              });
              await this.db.entitlement.updateMany({
                where: { id: ent.id, state: "GRACE" },
                data: { autoRenews: false },
              });
            } catch {
              // The grace-expiry cancellation pass will retry the provider handoff.
            }
          }
        }
      }
    }
    const expired = await this.db.entitlement.findMany({
      where: {
        environment: mode,
        source: { in: webSources },
        state: "GRACE",
        graceUntil: { lte: new Date() },
      },
    });
    for (const ent of expired) {
      // Stop benefits immediately even while the provider cancellation retries.
      await this.db.entitlement.updateMany({
        where: { id: ent.id, state: "GRACE" },
        data: { state: ent.autoRenews ? "SUSPENDED" : "EXPIRED" },
      });
    }
    const stopped = await this.db.entitlement.findMany({
      where: {
        environment: mode,
        source: { in: webSources },
        state: "SUSPENDED",
        autoRenews: true,
        graceUntil: { lte: new Date() },
      },
    });
    for (const ent of stopped) {
      if (!ent.subscriptionReference && ent.source === "WEB_FLUTTERWAVE") {
        await this.db.entitlement.update({
          where: { id: ent.id },
          data: { autoRenews: false, state: "EXPIRED" },
        });
        continue;
      }
      if (!ent.subscriptionReference) continue;
      try {
        await this.adapter(ent.source).cancelSubscription({
          code: ent.subscriptionReference,
        });
      } catch {
        continue;
      }
      await this.db.entitlement.update({
        where: { id: ent.id },
        data: { autoRenews: false, state: "EXPIRED" },
      });
    }
  }
}

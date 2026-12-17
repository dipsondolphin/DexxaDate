import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import {
  BillingEnvironment,
  CreditKind,
  Prisma,
  PurchaseSource,
} from "@prisma/client";
import {blockOverlappingGrant} from './financial-cutover';
import { randomUUID } from "node:crypto";
import { Database } from "./database";
import { billingEnvironment } from "./billing-events.policy";

@Injectable()
export class EntitlementService {
  constructor(private db: Database) {}
  async lock(
    tx: Prisma.TransactionClient,
    memberId: string,
    environment: BillingEnvironment,
  ) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${environment + ":" + memberId},0))::text`;
  }
  async current(memberId: string) {
    const now = new Date();
    const rows = await this.db.entitlement.findMany({
      where: {
        memberId,
        environment: billingEnvironment(),
        OR: [
          { state: "ACTIVE", periodEnd: { gt: now } },
          { state: "GRACE", graceUntil: { gt: now } },
        ],
      },
      select: {
        id:true,
        sku: true,
        source: true,
        state: true,
        periodEnd: true,
        graceUntil: true,
        autoRenews: true,
      },
    });
    return { items: rows };
  }
  async balances(memberId: string) {
    const groups = await this.db.creditLedger.groupBy({
      by: ["creditKind"],
      where: { memberId, environment: billingEnvironment() },
      _sum: { delta: true },
    });
    return {
      items: groups.map((g) => ({
        kind: g.creditKind,
        units: (g._sum.delta ?? 0n).toString(),
      })),
    };
  }
  async spend(
    memberId: string,
    kind: CreditKind,
    units: bigint,
    requestKey: string,
  ) {
    if (units <= 0n || units > 1000n)
      throw new BadRequestException("Invalid credit quantity");
    const environment = billingEnvironment();
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, memberId, environment);
      const effectKey = "spend-" + requestKey;
      const prior = await tx.creditLedger.findUnique({
        where: {
          environment_memberId_creditKind_effectKey: {
            environment,
            memberId,
            creditKind: kind,
            effectKey,
          },
        },
      });
      if (prior) {
        if (prior.delta !== -units)
          throw new ConflictException("Spend key has a different quantity");
        return { id: prior.id };
      }
      const balance = await tx.creditLedger.aggregate({
        where: { memberId, environment, creditKind: kind },
        _sum: { delta: true },
      });
      if ((balance._sum.delta ?? 0n) < units)
        throw new ConflictException("Insufficient credits");
      const result = await tx.creditLedger.create({
        data: {
          memberId,
          environment,
          creditKind: kind,
          delta: -units,
          reason: "FEATURE_USE",
          effectKey,
        },
      });
      return { id: result.id };
    });
  }
  async reserve(memberId: string, sku: string, source: "APPLE" | "GOOGLE") {
    const environment = billingEnvironment();
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, memberId, environment);
      await blockOverlappingGrant(tx,memberId);
      const product = await tx.product.findUnique({ where: { sku } });
      if (!product || product.kind !== "SUBSCRIPTION")
        throw new BadRequestException("Unknown subscription");
      await tx.entitlement.updateMany({
        where: {
          memberId,
          environment,
          state: "ACTIVE",
          autoRenews: false,
          periodEnd: { lte: new Date() },
        },
        data: { state: "EXPIRED" },
      });
      const existing = await tx.entitlement.findFirst({
        where: {
          memberId,
          environment,
          state: { in: ["PENDING", "ACTIVE", "GRACE", "SUSPENDED"] },
        },
      });
      if (existing) {
        if (
          existing.state === "PENDING" &&
          existing.sku === sku &&
          existing.source === source
        )
          return { id: existing.id };
        throw new ConflictException(
          "A membership is already active or pending",
        );
      }
      const created = await tx.entitlement.create({
        data: { memberId, environment, source, sku, state: "PENDING" },
      });
      return { id: created.id };
    });
  }
}

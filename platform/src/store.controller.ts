import {
  Body,
  Controller,
  Get,
  Query,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  RawBodyRequest,
  Req,
  UseGuards,
  BadRequestException,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import { Request } from "express";
import { z } from "zod";
import { SessionGuard, PricingGuard } from "./auth";
import { RevenueCatService } from "./revenuecat";
import { EntitlementService } from "./entitlements";
import { Database } from "./database";
import { billingEnvironment } from "./billing-events.policy";
import { randomUUID } from "node:crypto";

@Controller("billing/webhooks")
export class RevenueCatWebhookController {
  constructor(private service: RevenueCatService) {}
  @Post("revenuecat")
  @HttpCode(200)
  @SkipThrottle()
  async accept(
    @Req() req: RawBodyRequest<Request>,
    @Headers("authorization") auth?: string,
    @Headers("x-revenuecat-webhook-signature") signature?: string,
  ) {
    if (!req.rawBody || !auth || !signature)
      throw new BadRequestException("Signed store delivery required");
    await this.service.accept(req.rawBody, auth, signature);
    return { received: true };
  }
}
@Controller("billing/mobile")
@UseGuards(SessionGuard)
export class StoreMemberController {
  constructor(
    private service: RevenueCatService,
    private entitlements: EntitlementService,
    private db: Database,
  ) {}
  @Get("catalog")
  async catalog(@Req() req: { actorId: string }, @Query() query: unknown) {
    const parsed = z
      .strictObject({
        source: z.enum(["APPLE", "GOOGLE"]),
        appId: z.string().min(1).max(200),
      })
      .safeParse(query);
    if (
      !parsed.success ||
      !(process.env.REVENUECAT_APP_IDS ?? "")
        .split(",")
        .includes(parsed.data?.appId ?? "")
    )
      throw new BadRequestException("Invalid store application");
    const products = await this.db.storeProduct.findMany({
      where: { ...parsed.data, environment: billingEnvironment() },
      include: { product: true },
      orderBy: { sku: "asc" },
    });
    return {
      appUserId: req.actorId,
      products: products.map((p) => ({
        sku: p.sku,
        storeProductId: p.productId,
        kind: p.product.kind,
        units: p.product.units,
      })),
    };
  }
  @Get("entitlements")
  current(@Req() req: { actorId: string }) {
    return this.entitlements.current(req.actorId);
  }
  @Get("credits")
  credits(@Req() req: { actorId: string }) {
    return this.entitlements.balances(req.actorId);
  }
  @Post("sync")
  @HttpCode(200)
  sync(@Req() req: { actorId: string }) {
    return this.service.reconcile(req.actorId);
  }
  @Post("reservations")
  async reserve(@Req() req: { actorId: string }, @Body() body: unknown) {
    const value = z
      .strictObject({
        sku: z.string().max(64),
        source: z.enum(["APPLE", "GOOGLE"]),
      })
      .safeParse(body);
    if (!value.success)
      throw new BadRequestException("Invalid store reservation");
    await this.service.reconcile(req.actorId);
    return this.entitlements.reserve(
      req.actorId,
      value.data.sku,
      value.data.source,
    );
  }
  @Post("reservations/:id/release")
  @HttpCode(200)
  async release(
    @Req() req: { actorId: string },
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    if (
      !z.strictObject({ purchaseCancelled: z.literal(true) }).safeParse(body)
        .success
    )
      throw new BadRequestException("Confirm the store purchase was cancelled");
    return this.service.releaseReservation(req.actorId, id);
  }
}
@Controller("admin/billing")
@UseGuards(PricingGuard)
export class StoreAdminController {
  constructor(
    private db: Database,
    private service: RevenueCatService,
  ) {}
  @Post("store-products")
  async map(@Req() req: { actorId: string }, @Body() body: unknown) {
    const value = z
      .strictObject({
        appId: z.string().min(1).max(200),
        source: z.enum(["APPLE", "GOOGLE"]),
        productId: z.string().min(1).max(255),
        sku: z.string().min(1).max(64),
      })
      .safeParse(body);
    if (
      !value.success ||
      !(process.env.REVENUECAT_APP_IDS ?? "")
        .split(",")
        .includes(value.data?.appId ?? "")
    )
      throw new BadRequestException("Invalid approved store product");
    const data = { ...value.data, environment: billingEnvironment() };
    return this.db.$transaction(async (tx) => {
      // Preserve historical store transaction bindings. A changed mapping needs a new store product.
      const saved = await tx.storeProduct.findUnique({
        where: {
          appId_environment_source_productId: {
            appId: data.appId,
            environment: data.environment,
            source: data.source,
            productId: data.productId,
          },
        },
      });
      if (saved && saved.sku !== data.sku)
        throw new BadRequestException(
          "Store product already mapped to another SKU",
        );
      const mapping = await tx.storeProduct.upsert({
        where: {
          appId_environment_source_productId: {
            appId: data.appId,
            environment: data.environment,
            source: data.source,
            productId: data.productId,
          },
        },
        create: data,
        update: {},
      });
      await tx.accessAudit.create({
        data: {
          actorId: req.actorId,
          action: "billing.store_product.map",
          targetType: "store_product",
          targetId: randomUUID(),
          requestId: randomUUID(),
        },
      });
      return mapping;
    });
  }
  @Post("store-members/:id/reconcile")
  @HttpCode(200)
  sync(@Param("id", ParseUUIDPipe) id: string) {
    return this.service.reconcile(id);
  }
}

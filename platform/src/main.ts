import "reflect-metadata";
import {FinancialCutover} from './financial-cutover';
import {ProviderCleanup} from './provider-cleanup';
import {FinancialCutoverController} from './financial-cutover.controller';
import {PlatformPrivacy} from "./privacy";
import {PrivacyController,PrivacyAuthority} from "./privacy.controller";
import { ContactVerification, OtpDelivery } from './contacts';
import { ContactController } from './contacts.controller';
import { AwsFaceVerification } from './aws-face';
import { PhotoVerification } from './photo-verification';
import { VerificationCosts } from './verification-costs';
import { VerificationRouter, IdentityVerification } from './identity-verification';
import { TrustController, TrustAdminController, TrustWebhooksController, TrustAdminGuard,CameraHandoffController } from './trust.controller';
import { CameraTickets } from './camera-tickets';
import { TrustService } from './trust-service';
import { TrustWorker } from './trust-worker';
import { HealthController,Observability } from './observability';
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import helmet from "helmet";
import { EntitlementService } from "./entitlements";
import { RevenueCatService } from "./revenuecat";
import { RevenueCatApi } from "./revenuecat-api";
import {
  RevenueCatWebhookController,
  StoreMemberController,
  StoreAdminController,
} from "./store.controller";
import { Database } from "./database";
import { SessionAuthority, SessionGuard, PricingGuard } from "./auth";
import { BillingReminderController } from "./billing-reminders.controller";
import {
  BillingReminderDelivery,
  BillingReminderTransport,
} from "./billing-reminders";
import { CheckoutService } from "./checkout.service";
import {
  CheckoutController,
  BillingAdminController,
} from "./checkout.controller";
import { ProviderRouter } from "./provider-router";
import { BillingEventsService } from "./billing-events.service";
import {
  BillingEventsController,
  BillingReplayController,
} from "./billing-events.controller";
import { BillingEventWorker } from "./billing-events.worker";
import { PricingController } from "./pricing.controller";
import { PricingService } from "./pricing.service";

const contacts = process.env.CONTACT_VERIFICATION_ENABLED === 'true';
const stores = process.env.REVENUECAT_ENABLED === "true";
const enabled = process.env.BILLING_PHASE3_ENABLED === "true";
if (stores && !enabled)
  throw Error("Store billing requires the billing worker module");
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])],
  controllers: [
    PricingController,
    PrivacyController,
    FinancialCutoverController,
    HealthController,
    ...(contacts?[ContactController]:[]),
    ...(contacts?[TrustController,TrustAdminController,TrustWebhooksController,CameraHandoffController]:[]),
    ...(stores
      ? [
          RevenueCatWebhookController,
          StoreMemberController,
          StoreAdminController,
        ]
      : []),
    ...(enabled
      ? [
          CheckoutController,
          BillingAdminController,
          BillingEventsController,
          BillingReplayController,
          BillingReminderController,
        ]
      : []),
  ],
  providers: [
    Database,
    PlatformPrivacy,
    FinancialCutover,
    ProviderCleanup,
    PrivacyAuthority,
    Observability,
    EntitlementService,
    ...(contacts?[ContactVerification,OtpDelivery]:[]),
    ...(contacts?[AwsFaceVerification,PhotoVerification,VerificationCosts,VerificationRouter,IdentityVerification,TrustService,TrustWorker,TrustAdminGuard,CameraTickets]:[]),
    BillingReminderTransport,
    ...(stores ? [RevenueCatApi, RevenueCatService] : []),
    SessionAuthority,
    SessionGuard,
    PricingGuard,
    PricingService,
    ...(enabled
      ? [
          ProviderRouter,
          CheckoutService,
          BillingEventsService,
          BillingEventWorker,
          BillingReminderDelivery,

        ]
      : []),
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class PricingModule {}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(PricingModule, {
    logger: false,
    abortOnError: false,
    rawBody: true,
  });
  app.use(helmet());
  app.use(app.get(Observability).middleware);
  // Enable only for exact private reverse-proxy addresses; the edge must overwrite X-Forwarded-For.
  const proxies=(process.env.TRUST_PROXY_ADDRESSES??'').split(',').filter(Boolean);
  if(proxies.length)app.set('trust proxy',proxies);
  app.useBodyParser("json", { limit: "32kb" });
  const origins = (process.env.PRICING_CORS_ORIGINS ?? "")
    .split(",")
    .filter(Boolean);
  app.enableCors({
    origin: origins,
    methods: ["GET", "POST"],
    allowedHeaders: ["Authorization", "Content-Type"],
  });
  app.enableShutdownHooks();
  return app;
}

async function main() {
  const port = Number(process.env.PRICING_PORT);
  const host = process.env.PRICING_HOST;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid pricing listen address");
  const app = await createApp();
  await app.listen(port, host);
}
if (require.main === module)
  main().catch(() => {
    console.error(
      "Pricing service startup failed. Check database, session authority and listen settings.",
    );
    process.exitCode = 1;
  });

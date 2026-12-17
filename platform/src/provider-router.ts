import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PurchaseSource } from "@prisma/client";
import Redis from "ioredis";
import { Database } from "./database";
import { PaymentProvider, ProviderError } from "./payment-provider";
import { FlutterwaveAdapter } from "./flutterwave";
import { PaystackAdapter } from "./paystack";
import { StripeAdapter } from './stripe';
import { PaddleAdapter } from './paddle';

@Injectable()
export class ProviderRouter implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly providers = new Map<string, PaymentProvider>();
  constructor(private readonly db: Database) {
    if (!process.env.BILLING_REDIS_URL)
      throw new Error("Billing Redis URL required");
    this.redis = new Redis(process.env.BILLING_REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    this.redis.on("error", () => {});
    if (process.env.PAYSTACK_SECRET_KEY)
      this.providers.set("WEB_PAYSTACK", PaystackAdapter.fromEnv());
    if (process.env.FLUTTERWAVE_ENABLED === "true")
      this.providers.set("WEB_FLUTTERWAVE", FlutterwaveAdapter.fromEnv());
    if(process.env.STRIPE_ENABLED==='true')this.providers.set('STRIPE',new StripeAdapter());
    if(process.env.PADDLE_ENABLED==='true')this.providers.set('PADDLE',new PaddleAdapter());
  }
  get(source: PurchaseSource | string): PaymentProvider {
    const provider = this.providers.get(source);
    if (!provider)
      throw new ServiceUnavailableException("Payment provider unavailable");
    return provider;
  }
  private key(provider: PaymentProvider) {
    return (
      "solace:billing:" +
      process.env.BILLING_ENVIRONMENT +
      ":" +
      provider.source +
      ":circuit"
    );
  }
  async candidates(country: string, currency: string, method: string) {
    const routes = await this.db.paymentRoute.findMany({
      where: { country, currency, method, enabled: true },
      orderBy: { priority: "asc" },
    });
    const providers: PaymentProvider[] = [];
    for (const route of routes) {
      if(['PADDLE','STRIPE'].includes(route.source)){
        const flag=await this.db.platformFeature.findUnique({where:{key:route.source==='PADDLE'?'paddle_billing':'stripe_billing'}});
        if(!flag?.enabled)continue;
      }
      const provider = this.providers.get(route.source);
      if (provider && !(await this.redis.exists(this.key(provider))))
        providers.push(provider);
    }
    if (!providers.length)
      throw new ServiceUnavailableException("No payment provider is available");
    return providers;
  }
  async run<T>(
    provider: PaymentProvider,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (await this.redis.exists(this.key(provider)))
      throw new ProviderError("Payment provider circuit is open", false, true);
    try {
      const value = await operation();
      await this.redis.del(this.key(provider) + ":failures");
      return value;
    } catch (error) {
      if (error instanceof ProviderError && error.retryable) {
        await this.redis.eval(
          "local n=redis.call('INCR',KEYS[1]);redis.call('EXPIRE',KEYS[1],60);if n>=3 then redis.call('SET',KEYS[2],'open','EX',30) end;return n",
          2,
          this.key(provider) + ":failures",
          this.key(provider),
        );
      }
      throw error;
    }
  }
  async onModuleDestroy() {
    this.redis.disconnect();
  }
}

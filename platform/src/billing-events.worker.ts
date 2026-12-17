import {
  Optional,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Queue, Worker } from "bullmq";
import { randomUUID } from "node:crypto";
import { BillingReminderDelivery } from "./billing-reminders";
import { RevenueCatService } from "./revenuecat";
import { Database } from "./database";
import { BillingEventsService } from "./billing-events.service";

@Injectable()
export class BillingEventWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private queue?: Queue;
  private worker?: Worker;
  private polling = false;
  constructor(
    private readonly db: Database,
    private readonly events: BillingEventsService,
    private readonly delivery?: BillingReminderDelivery,
    @Optional() private readonly stores?: RevenueCatService,
  ) {}
  async onModuleInit() {
    const url = new URL(process.env.BILLING_REDIS_URL ?? "");
    const connection = {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      db: Number(url.pathname.slice(1) || 0),
      ...(url.protocol === "rediss:" ? { tls: {} } : {}),
      maxRetriesPerRequest: null,
    };
    const name = "solace-billing-" + process.env.BILLING_ENVIRONMENT;
    this.queue = new Queue(name, { connection });
    this.worker = new Worker(
      name,
      async (job) => {
        const id = String(job.data.id);
        const row = await this.db.billingOutbox.findUniqueOrThrow({
          where: { id },
        });
        if (row.state === "DONE") return;
        const leaseToken = randomUUID();
        const now = new Date();
        const claimed = await this.db.billingOutbox.updateMany({
          where: {
            id,
            OR: [
              { state: { in: ["PENDING", "RETRY"] } },
              { state: "RUNNING", leaseUntil: { lt: now } },
            ],
          },
          data: {
            state: "RUNNING",
            leaseToken,
            leaseUntil: new Date(+now + 300_000),
            attempts: { increment: 1 },
          },
        });
        if (!claimed.count) throw Error("Job lease busy");
        try {
          if (row.jobType !== "WEBHOOK" || !row.eventId)
            throw Error("Unsupported job");
          const event = await this.db.webhookEvent.findUniqueOrThrow({
            where: { id: row.eventId },
          });
          if (event.provider === "REVENUECAT") {
            if (!this.stores) throw Error("Store billing unavailable");
            await this.stores.handleEvent(event.id);
          } else await this.events.handleEvent(row.eventId);
          await this.db.billingOutbox.updateMany({
            where: { id, leaseToken },
            data: { state: "DONE", leaseUntil: null, leaseToken: null },
          });
        } catch {
          await this.db.billingOutbox.updateMany({
            where: { id, leaseToken },
            data: {
              state: row.attempts >= 9 ? "DEAD" : "RETRY",
              leaseUntil: null,
              leaseToken: null,
              dueAt: new Date(
                Date.now() +
                  Math.min(300_000, 1000 * 2 ** Math.min(row.attempts, 8)),
              ),
            },
          });
          throw Error("Billing processing requires retry");
        }
      },
      { connection, concurrency: 2 },
    );
    this.worker.on("error", () => {});
    this.queue.on("error", () => {});
    this.timer = setInterval(() => void this.poll().catch(() => {}), 1000);
    this.timer.unref();
    await this.poll();
  }
  async poll() {
    if (this.polling || !this.queue) return;
    this.polling = true;
    try {
      await this.events.processDunning();
      await this.events.reconcileAdjustments?.();
      await this.stores?.tick();
      await this.delivery?.tick();
      const rows = await this.db.billingOutbox.findMany({
        where: {
          event: {
            environment:
              process.env.BILLING_ENVIRONMENT === "LIVE" ? "LIVE" : "SANDBOX",
          },
          OR: [
            { state: { in: ["PENDING", "RETRY"] }, dueAt: { lte: new Date() } },
            { state: "RUNNING", leaseUntil: { lt: new Date() } },
          ],
        },
        orderBy: { dueAt: "asc" },
        take: 50,
      });
      for (const row of rows)
        await this.queue.add(
          "event",
          { id: row.id },
          {
            jobId: row.id + "-" + row.attempts,
            attempts: 3,
            backoff: { type: "exponential", delay: 1000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        );
    } finally {
      this.polling = false;
    }
  }
  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.worker?.close();
    await this.queue?.close();
  }
}

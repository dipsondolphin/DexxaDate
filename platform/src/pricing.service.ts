import {
  BadRequestException, ConflictException, Injectable, NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Database } from './database';
import { computeStorePrice } from './store-price';

const country = z.string().regex(/^[A-Z]{2}$/);
const currencies = new Set<string>(Intl.supportedValuesOf('currency'));
const currency = z.string().regex(/^[A-Z]{3}$/).refine(value => currencies.has(value));
const channel = z.enum(['WEB', 'IOS', 'ANDROID']);
const store = z.enum(['IOS', 'ANDROID']);
const program = z.string().trim().min(1).max(100);
const sku = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const date = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const amount = z.string().regex(/^[1-9]\d{0,18}$/).transform(BigInt)
  .refine(value => value <= 9223372036854775807n);
const validity = { effectiveFrom: date, effectiveTo: date.optional() };
const validWindow = (value: { effectiveFrom: Date; effectiveTo?: Date }) =>
  value.effectiveTo === undefined || value.effectiveTo > value.effectiveFrom;
const listInput = z.strictObject({ country, currency, channel, at: date, sku: sku.optional() });
const priceInput = z.strictObject({
  country, currency, channel, sku, amountMinor: amount, ...validity,
  storeProductId: z.string().trim().min(1).max(255).optional(),
  replacePriceId: z.uuid().optional(),
}).refine(validWindow).refine(value =>
  value.channel === 'WEB' ? !value.storeProductId : Boolean(value.storeProductId));
const feeInput = z.strictObject({
  country, channel, program, feeRate: z.string().regex(/^0(?:\.\d{1,9})?$/), effectiveFrom: date,
});
const pointInput = z.strictObject({
  country, currency, channel: store, amountMinor: amount, ...validity,
}).refine(validWindow);
const quoteInput = z.strictObject({
  country, currency, sku, channel: store, at: date, webProgram: program, storeProgram: program,
});

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      message: 'Invalid pricing input',
      fields: result.error.issues.map(issue => issue.path.join('.') || 'request'),
    });
  }
  return result.data;
}

const effectiveAt = (at: Date) => ({
  effectiveFrom: { lte: at },
  OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
});

type Tx = Prisma.TransactionClient;
function audit(tx: Tx, actorId: string, action: string, targetType: string, targetId: string) {
  return tx.accessAudit.create({
    data: { actorId, action, targetType, targetId, requestId: randomUUID() },
  });
}

@Injectable()
export class PricingService {
  constructor(private readonly db: Database) {}

  private async write<T>(change: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.db.$transaction(change, { isolationLevel: 'Serializable' });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError) {
        if (['P2002', 'P2004', 'P2034'].includes(err.code)) {
          throw new ConflictException('Pricing configuration conflicts with another change. Refresh and retry.');
        }
        if (err.code === 'P2003') throw new BadRequestException('Unknown pricing reference.');
      }
      throw err;
    }
  }

  async prices(input: unknown) {
    const { at, ...scope } = parse(listInput, input);
    const prices = await this.db.priceCatalog.findMany({
      where: { ...scope, ...effectiveAt(at) }, orderBy: { sku: 'asc' },
    });
    return prices.map(price => ({ ...price, amountMinor: price.amountMinor.toString() }));
  }

  async createPrice(input: unknown, actor: string) {
    const { replacePriceId, ...data } = parse(priceInput, input);
    const { country, currency, channel, sku, effectiveFrom, effectiveTo } = data;
    const scope = { country, currency, channel, sku };

    return this.write(async tx => {
      if (channel !== 'WEB') {
        const point = await tx.storePricePoint.findFirst({
          where: { country, currency, channel, amountMinor: data.amountMinor, ...effectiveAt(effectiveFrom) },
          select: { id: true },
        });
        if (!point) throw new UnprocessableEntityException('Configure the storefront price point before publishing.');
      }
      if (replacePriceId) {
        const old = await tx.priceCatalog.findFirst({
          where: { id: replacePriceId, ...scope, ...effectiveAt(effectiveFrom) },
        });
        if (!old || old.effectiveFrom >= effectiveFrom) {
          throw new ConflictException('The selected price cannot be replaced at that time.');
        }
        await tx.priceCatalog.update({
          where: { id: old.id }, data: { effectiveTo: effectiveFrom },
        });
        await audit(tx, actor, 'pricing.price.close', 'price_catalog', old.id);
      }

      const overlap = await tx.priceCatalog.findFirst({
        where: {
          ...scope,
          ...(effectiveTo && { effectiveFrom: { lt: effectiveTo } }),
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: effectiveFrom } }],
        },
        select: { id: true },
      });
      if (overlap) throw new ConflictException('An existing price covers part of this period.');
      const price = await tx.priceCatalog.create({ data, select: { id: true } });
      await audit(tx, actor, 'pricing.price.create', 'price_catalog', price.id);
      return price;
    });
  }

  async createFee(input: unknown, actor: string) {
    const data = parse(feeInput, input);
    return this.write(async tx => {
      const fee = await tx.channelFeeConfig.create({ data, select: { id: true } });
      await audit(tx, actor, 'pricing.fee.create', 'channel_fee_config', fee.id);
      return fee;
    });
  }

  async createPoint(input: unknown, actor: string) {
    const data = parse(pointInput, input);
    return this.write(async tx => {
      const point = await tx.storePricePoint.create({ data, select: { id: true } });
      await audit(tx, actor, 'pricing.point.create', 'store_price_points', point.id);
      return point;
    });
  }

  async quote(input: unknown) {
    const { country, currency, sku, channel, at, webProgram, storeProgram } = parse(quoteInput, input);
    const window = effectiveAt(at);
    const feeQuery = (feeChannel: 'IOS' | 'ANDROID' | 'WEB', feeProgram: string) =>
      this.db.channelFeeConfig.findFirst({
        where: { country, channel: feeChannel, program: feeProgram, effectiveFrom: { lte: at } },
        orderBy: { effectiveFrom: 'desc' },
      });
    const [web, webFee, storeFee, points] = await this.db.$transaction([
      this.db.priceCatalog.findFirst({ where: { country, currency, sku, channel: 'WEB', ...window } }),
      feeQuery('WEB', webProgram),
      feeQuery(channel, storeProgram),
      this.db.storePricePoint.findMany({
        where: { country, currency, channel, ...window }, select: { amountMinor: true },
      }),
    ], { isolationLevel: 'RepeatableRead' });

    if (!web || !webFee || !storeFee || !points.length) {
      throw new NotFoundException('Active web pricing, fee schedules and store price points are required.');
    }
    try {
      const result = computeStorePrice(web.amountMinor, webFee.feeRate.toFixed(9), storeFee.feeRate.toFixed(9),
        points.map(point => point.amountMinor));
      return { sku, country, currency, channel, at, amountMinor: result.toString() };
    } catch (err) {
      if (err instanceof RangeError) throw new UnprocessableEntityException('No allowed store price covers the required proceeds.');
      throw err;
    }
  }
}

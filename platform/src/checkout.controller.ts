import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { PricingGuard, SessionGuard } from './auth';
import { CheckoutService } from './checkout.service';
import { Database } from './database';
import { EntitlementService } from './entitlements';
import { billingEnvironment } from './billing-events.policy';
import { z } from 'zod';
import { BadRequestException } from '@nestjs/common';

type AuthenticatedRequest = {actorId:string};

@Controller('billing')
@UseGuards(SessionGuard)
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService,private db:Database,private entitlements:EntitlementService) {}
  @Get('catalog') async catalog(@Query() query:unknown){
    const parsed=z.strictObject({country:z.string().regex(/^[A-Z]{2}$/),currency:z.string().regex(/^[A-Z]{3}$/)}).safeParse(query);
    if(!parsed.success)throw new BadRequestException('Choose a country and currency');
    const now=new Date(),rows=await this.db.priceCatalog.findMany({where:{...parsed.data,channel:'WEB',effectiveFrom:{lte:now},OR:[{effectiveTo:null},{effectiveTo:{gt:now}}]},include:{product:true},orderBy:{amountMinor:'asc'}});
    return {environment:billingEnvironment(),items:rows.map(r=>({sku:r.sku,amountMinor:r.amountMinor.toString(),currency:r.currency,kind:r.product.kind,units:r.product.units,intervalMonths:r.product.intervalMonths}))};
  }
  @Get('me') async current(@Req() req:AuthenticatedRequest){return {entitlements:await this.entitlements.current(req.actorId),credits:await this.entitlements.balances(req.actorId)};}

  @Post('orders')
  create(@Req() req: AuthenticatedRequest, @Body() body:unknown) {
    return this.checkout.create(req.actorId,body);
  }

  @Get('orders/:id')
  get(@Req() req:AuthenticatedRequest, @Param('id', ParseUUIDPipe) id:string) {
    return this.checkout.get(req.actorId,id);
  }

  @Post('orders/:id/verify')
  @HttpCode(200)
  verify(@Req() req:AuthenticatedRequest, @Param('id', ParseUUIDPipe) id:string) {
    return this.checkout.verify(req.actorId,id);
  }

  @Post('subscriptions/:id/cancel')
  @HttpCode(200)
  cancel(@Req() req:AuthenticatedRequest, @Param('id', ParseUUIDPipe) id:string) {
    return this.checkout.cancel(req.actorId,id,false);
  }
}

@Controller('admin/billing')
@UseGuards(PricingGuard)
export class BillingAdminController {
  constructor(private readonly checkout:CheckoutService) {}

  @Post('orders/:id/refunds')
  refund(@Req() req:AuthenticatedRequest, @Param('id', ParseUUIDPipe) id:string, @Body() body:unknown) {
    return this.checkout.refund(req.actorId,id,body);
  }

  @Post('subscriptions/:id/cancel')
  @HttpCode(200)
  cancel(@Req() req:AuthenticatedRequest, @Param('id', ParseUUIDPipe) id:string) {
    return this.checkout.cancel(req.actorId,id,true);
  }
}

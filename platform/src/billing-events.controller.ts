import { BadRequestException, Body, Controller, Headers, HttpCode, Param, ParseUUIDPipe, Post, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Request } from 'express';
import { z } from 'zod';
import { PricingGuard } from './auth';
import { BillingEventsService } from './billing-events.service';

@Controller('billing/webhooks')
export class BillingEventsController {
  constructor(private readonly events: BillingEventsService) {}

  @Post('paystack')
  @HttpCode(200)
  @SkipThrottle()
  async paystack(@Req() req: RawBodyRequest<Request>, @Headers('paystack-signature') modern?: string, @Headers('x-paystack-signature') legacy?: string) {
    // Never fall back from a present but invalid modern header to a legacy signature.
    const signature=modern===undefined?legacy:modern;
    if (!req.rawBody || !signature) throw new BadRequestException('Missing signed delivery');
    await this.events.accept(req.rawBody, signature);
    return { received: true };
  }
  @Post('flutterwave')
  @HttpCode(200)
  @SkipThrottle()
  async flutterwave(@Req() req:RawBodyRequest<Request>,@Headers('verif-hash') signature?:string){
    if(!req.rawBody||!signature)throw new BadRequestException('Missing signed delivery');
    await this.events.accept(req.rawBody,signature,'WEB_FLUTTERWAVE');
    return {received:true};
  }
  @Post('stripe') @HttpCode(200) @SkipThrottle()
  async stripe(@Req() req:RawBodyRequest<Request>,@Headers('stripe-signature') signature?:string){
    if(!req.rawBody||!signature)throw new BadRequestException('Missing signed delivery');
    await this.events.accept(req.rawBody,signature,'STRIPE');return {received:true};
  }
  @Post('paddle') @HttpCode(200) @SkipThrottle()
  async paddle(@Req() req:RawBodyRequest<Request>,@Headers('paddle-signature') signature?:string){
    if(!req.rawBody||!signature)throw new BadRequestException('Missing signed delivery');
    await this.events.accept(req.rawBody,signature,'PADDLE');return {received:true};
  }
}

@Controller('admin/billing/webhooks')
@UseGuards(PricingGuard)
export class BillingReplayController {
  constructor(private readonly events: BillingEventsService) {}

  @Post(':id/replay')
  async replay(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: Request & { actorId: string }) {
    const result = z.strictObject({requestKey:z.uuid(),reason:z.string().trim().min(4).max(240)}).safeParse(body);
    if (!result.success) throw new BadRequestException('Supply a request UUID and short review reason');
    return this.events.replay(id, result.data.requestKey, result.data.reason, req.actorId);
  }
}

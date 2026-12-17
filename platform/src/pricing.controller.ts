import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { PricingGuard } from './auth';
import { PricingService } from './pricing.service';

type AdminRequest = { actorId: string };

@UseGuards(PricingGuard)
@Controller('admin/pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get('prices')
  prices(@Query() query: unknown) {
    return this.pricing.prices(query);
  }

  @Post('prices')
  createPrice(@Body() body: unknown, @Req() request: AdminRequest) {
    return this.pricing.createPrice(body, request.actorId);
  }

  @Post('fees')
  createFee(@Body() body: unknown, @Req() request: AdminRequest) {
    return this.pricing.createFee(body, request.actorId);
  }

  @Post('points')
  createPoint(@Body() body: unknown, @Req() request: AdminRequest) {
    return this.pricing.createPoint(body, request.actorId);
  }

  @Post('quote')
  @HttpCode(200)
  quote(@Body() body: unknown) {
    return this.pricing.quote(body);
  }
}

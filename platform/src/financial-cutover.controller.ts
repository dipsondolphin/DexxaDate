import {BadRequestException,Body,Controller,Headers,Post} from '@nestjs/common';
import {z} from 'zod';
import {PrivacyAuthority} from './privacy.controller';
import {FinancialCutover} from './financial-cutover';

@Controller('internal/financial-cutover')
export class FinancialCutoverController {
 constructor(private auth:PrivacyAuthority,private cutover:FinancialCutover){}
 @Post('status') status(@Headers('authorization') header?:string){
  this.auth.read(header,'financial-cutover-service','cutover-status');
  return this.cutover.status();
 }
 @Post('membership') membership(@Headers('authorization') header?:string){
  return this.cutover.membership(this.auth.read(header,'membership-service','cutover-membership').account);
 }
 @Post('points') points(@Headers('authorization') header:string,@Body() body:unknown){
  const {account}=this.auth.read(header,'referral-service','cutover-points');
  const parsed=z.strictObject({before:z.uuid().optional(),limit:z.number().int().min(1).max(100).default(20)}).safeParse(body);
  if(!parsed.success)throw new BadRequestException('Invalid credit history request');
  return this.cutover.points(account,parsed.data.before,parsed.data.limit);
 }
 @Post('points/apply') apply(@Headers('authorization') header:string,@Body() body:unknown){
  return this.cutover.updatePoints(this.auth.read(header,'referral-service','cutover-points-write').account,body);
 }
}

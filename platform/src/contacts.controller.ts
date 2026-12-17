import { Body, Controller, Get, Post, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { SessionGuard } from './auth';
import { ContactVerification } from './contacts';
@Controller('verification/contact')
@UseGuards(SessionGuard)
export class ContactController {
  constructor(private contact:ContactVerification){}
  @Get() status(@Req() req:{actorId:string}){return this.contact.status(req.actorId);}
  @Post('request')
  request(@Req() req:{actorId:string;ip:string;headers:Record<string,string|undefined>},@Body() body:unknown){
    const parsed=z.strictObject({phone:z.string().max(16),device:z.string().min(16).max(200)}).safeParse(body);
    if(!parsed.success)throw new BadRequestException('Enter your international phone number');
    return this.contact.request(req.actorId,parsed.data.phone,req.ip,parsed.data.device);
  }
  @Post('verify')
  verify(@Req() req:{actorId:string},@Body() body:unknown){
    const parsed=z.strictObject({challengeId:z.uuid(),code:z.string().regex(/^\d{6}$/)}).safeParse(body);
    if(!parsed.success)throw new BadRequestException('Enter your six-digit code');
    return this.contact.verify(req.actorId,parsed.data.challengeId,parsed.data.code);
  }
}

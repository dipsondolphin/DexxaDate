import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards, ConflictException, BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SessionGuard } from './auth';
import { Database } from './database';
import { seal } from './billing-crypto';
import { billingEnvironment } from './billing-events.policy';

@Controller('billing/reminders')
@UseGuards(SessionGuard)
export class BillingReminderController {
  constructor(private db:Database) {}
  @Get()
  async list(@Req() req:{actorId:string}) {
    return this.db.billingReminder.findMany({where:{memberId:req.actorId,entitlement:{environment:billingEnvironment()}},
      select:{id:true,messageType:true,channel:true,dueAt:true,deliveredAt:true,cancelledAt:true},orderBy:{createdAt:'desc'},take:50});
  }
  @Post('devices')
  async device(@Req() req:{actorId:string},@Body() input:unknown) {
    const parsed=z.strictObject({token:z.string().min(20).max(4096),consent:z.literal(true)}).safeParse(input);
    if(!parsed.success)throw new BadRequestException('Push consent and a valid device token are required');
    const {token}=parsed.data;
    const tokenHash=createHash('sha256').update(token).digest('hex');
    try{
      const device=await this.db.$transaction(async tx=>{
        const key={environment:billingEnvironment(),tokenHash};
        const existing=await tx.billingPushDevice.findUnique({where:{environment_tokenHash:key}});
        if(existing&&existing.memberId!==req.actorId)throw new ConflictException('Device already registered');
        if(!existing&&await tx.billingPushDevice.count({where:{memberId:req.actorId,environment:billingEnvironment(),revokedAt:null}})>=10)
          throw new ConflictException('Revoke an unused device before registering another');
        return tx.billingPushDevice.upsert({where:{environment_tokenHash:key},
          create:{...key,memberId:req.actorId,tokenCipher:seal(token)},update:{revokedAt:null,consentedAt:new Date()}});
      },{isolationLevel:'Serializable'});
      return {id:device.id};
    }catch(error){
      if(error instanceof ConflictException)throw error;
      throw new ConflictException('Refresh device registration and retry');
    }
  }
  @Post('devices/:id/revoke')
  async revoke(@Req() req:{actorId:string},@Param('id',ParseUUIDPipe) id:string) {
    const result=await this.db.billingPushDevice.updateMany({where:{id,memberId:req.actorId,environment:billingEnvironment()},
      data:{revokedAt:new Date()}});
    if(!result.count)throw new NotFoundException();
    return {revoked:true};
  }
}

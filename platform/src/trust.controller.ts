import { BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Headers, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Query, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Request } from 'express';
import { z } from 'zod';
import { SessionAuthority, SessionGuard } from './auth';
import { Database } from './database';
import { PhotoVerification } from './photo-verification';
import { IdentityVerification } from './identity-verification';
import { TrustService } from './trust-service';
import { CameraTickets } from './camera-tickets';
import { secureEqual } from './identity-provider';
import { IdentityProviderError } from './identity-provider';
import { ServiceUnavailableException } from '@nestjs/common';
import { Observability } from './observability';
import {randomUUID} from 'node:crypto';

function parse<S extends z.ZodType>(schema:S,body:unknown):z.output<S>{const result=schema.safeParse(body);if(!result.success)throw new BadRequestException('Please check the information you entered');return result.data;}
type MemberRequest={actorId:string;headers:{authorization?:string}};
const purpose=z.enum(['BIOMETRIC_VERIFICATION','ID_VERIFICATION','FACE_DEDUPLICATION']);
@Injectable()
export class TrustAdminGuard implements CanActivate {
  constructor(private auth:SessionAuthority,private db:Database){}
  async canActivate(context:ExecutionContext){
    const session=await this.auth.member(context);
    if(!session.mfaEnabled||session.mfaMethod!=='totp'||!await this.db.staffRoleAssignment.findFirst({where:{memberId:session.sub,role:{in:['TRUST_REVIEWER','GLOBAL_ADMIN']},revokedAt:null}}))throw new ForbiddenException();
    return true;
  }
}
@Controller('verification')
@UseGuards(SessionGuard)
export class TrustController {
  constructor(private service:TrustService,private photos:PhotoVerification,private identity:IdentityVerification,private tickets:CameraTickets){}
  @Post('camera-tickets') cameraTicket(@Req() req:MemberRequest,@Body() body:unknown){const value=parse(z.strictObject({purpose:z.enum(['CAMERA','IDENTITY']).default('CAMERA')}),body);return this.tickets.issue(req.headers.authorization!,value.purpose);}
  @Get('access') access(@Req() req:MemberRequest,@Query() query:unknown){return this.service.access(req.actorId,parse(z.strictObject({otherId:z.uuid().optional()}),query).otherId);}
  @Post('visibility') visible(@Req() req:MemberRequest,@Body() body:unknown){return this.service.visible(req.actorId,parse(z.strictObject({ids:z.array(z.uuid()).max(100)}),body).ids);}
  @Get() status(@Req() req:MemberRequest){return this.service.status(req.actorId);}
  @Post('consent') consent(@Req() req:MemberRequest,@Body() body:unknown){
    const value=parse(z.strictObject({purpose,noticeVersion:z.string().min(1).max(64)}),body);
    return this.service.consent(req.actorId,value.purpose,value.noticeVersion);
  }
  @Post('consent/withdraw') withdraw(@Req() req:MemberRequest,@Body() body:unknown){return this.service.withdraw(req.actorId,parse(z.strictObject({purpose}),body).purpose);}
  @Post('photos') createPhoto(@Req() req:MemberRequest,@Body() body:unknown){
    if(process.env.PHOTO_VERIFICATION_ENABLED!=='true')throw new ForbiddenException('Camera checks are not available yet');
    const value=parse(z.strictObject({requestKey:z.uuid(),photoIds:z.array(z.uuid()).min(3).max(10)}),body);
    return this.photos.create(req.actorId,value.requestKey,req.headers.authorization!,value.photoIds);
  }
  @Post('photos/:id/complete') completePhoto(@Req() req:MemberRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.photos.complete(req.actorId,id,req.headers.authorization!);}
  @Post('identity') startIdentity(@Req() req:MemberRequest,@Body() body:unknown){
    if(process.env.ID_VERIFICATION_ENABLED!=='true')throw new ForbiddenException('Identity checks are not available yet');
    const value=parse(z.strictObject({requestKey:z.uuid(),country:z.string().regex(/^[A-Z]{2}$/),documentType:z.enum(['NIN','BVN','PASSPORT','ID_CARD','DRIVERS_LICENSE']),documentNumber:z.string().regex(/^[A-Za-z0-9 -]{4,40}$/).optional()}),body);
    return this.identity.start(req.actorId,value.requestKey,value.country,value.documentType,value.documentNumber,req.headers.authorization!);
  }
  @Post('identity/:id/refresh') refresh(@Req() req:MemberRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.identity.refresh(req.actorId,id);}
  @Post('device') device(@Req() req:MemberRequest,@Body() body:unknown){return this.service.recordDevice(req.actorId,parse(z.strictObject({device:z.string().regex(/^\S{16,200}$/)}),body).device);}
  @Post('reports') report(@Req() req:MemberRequest,@Body() body:unknown){const value=parse(z.strictObject({memberId:z.uuid(),reason:z.enum(['IMPERSONATION','HARASSMENT','SCAM','UNDER_AGE','OTHER'])}),body);return this.service.report(req.actorId,value.memberId,value.reason);}
  @Post('blocks') block(@Req() req:MemberRequest,@Body() body:unknown){return this.service.block(req.actorId,parse(z.strictObject({memberId:z.uuid()}),body).memberId);}
}
@Controller('internal/verification')
export class CameraHandoffController {
  constructor(private tickets:CameraTickets){}
  @Post('tickets/consume') consume(@Headers('authorization') authorization='',@Body() body:unknown){
    const secret=process.env.TRUST_HANDOFF_INTERNAL_SECRET??'';
    if(secret.length<48||!secureEqual('Bearer '+secret,authorization))throw new ForbiddenException();
    return this.tickets.consume(parse(z.strictObject({ticket:z.string().length(43)}),body).ticket);
  }
}
@Controller('verification/webhooks')
export class TrustWebhooksController {
  constructor(private service:IdentityVerification){}
  @Post('sumsub') @HttpCode(200) @SkipThrottle()
  async sumsub(@Req() req:RawBodyRequest<Request>,@Headers('x-payload-digest') signature='',@Headers('x-payload-digest-alg') algorithm=''){
    if(!req.rawBody)throw new BadRequestException();
    try{await this.service.sumsubWebhook(req.rawBody,signature,algorithm);}catch(error){if(error instanceof IdentityProviderError&&!error.retryable)throw new ForbiddenException('Invalid verification delivery');throw new ServiceUnavailableException('Verification delivery needs another attempt');}return {received:true};
  }
  @Post('smile') @HttpCode(200) @SkipThrottle()
  async smile(@Req() req:RawBodyRequest<Request>,@Headers('response-signature') signature='',@Headers('response-timestamp') timestamp=''){
    if(!req.rawBody)throw new BadRequestException();
    try{await this.service.smileWebhook(req.rawBody,signature,timestamp);}catch(error){if(error instanceof IdentityProviderError&&!error.retryable)throw new ForbiddenException('Invalid verification delivery');throw new ServiceUnavailableException('Verification delivery needs another attempt');}return {received:true};
  }
}
@Controller('admin/trust')
@UseGuards(TrustAdminGuard)
export class TrustAdminController {
  constructor(private service:TrustService,private metrics:Observability,private db:Database){}
  @Get('metrics') metricsView(){return this.metrics.snapshot();}
  @Get() dashboard(@Req() req:MemberRequest){return this.service.dashboard(req.actorId);}
  @Get('members/:id/risk') async risk(@Req() req:MemberRequest,@Param('id',new ParseUUIDPipe()) id:string){await this.db.accessAudit.create({data:{actorId:req.actorId,action:'risk.read',targetType:'member',targetId:id,requestId:randomUUID()}});return this.service.risk(id);}
  @Post('cases/:id') review(@Req() req:MemberRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:unknown){return this.service.review(req.actorId,id,parse(z.strictObject({decision:z.enum(['CLOSE','RESTRICT','LIFT'])}),body).decision);}
}

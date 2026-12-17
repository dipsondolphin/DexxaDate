import {Body,ConflictException,Controller,Get,Headers,Injectable,Optional,Post,UnauthorizedException,ServiceUnavailableException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {PlatformPrivacy} from './privacy';
import {trustedServiceUrl} from './service-url';
import {ProviderCleanup} from './provider-cleanup';
const grant=z.object({sub:z.string(),scope:z.string(),account:z.uuid(),job:z.uuid().optional(),lease:z.string().max(100).optional(),exp:z.number().int()});
@Injectable()
export class PrivacyAuthority {
 read(header:string|undefined,sub:string,scope:string){
  const token=/^Bearer ([^\s,]{1,8192})$/.exec(header??'')?.[1]??'',parts=token.split('.'),key=process.env.TOKEN_SECRET??'';
  if(key.length<48||parts.length!==2)throw new UnauthorizedException();
  const expected=createHmac('sha256',key).update(parts[0]).digest(),actual=Buffer.from(parts[1],'base64url');
  if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new UnauthorizedException();
  let data;try{data=grant.parse(JSON.parse(Buffer.from(parts[0],'base64url').toString()));}catch{throw new UnauthorizedException();}
  if(data.sub!==sub||data.scope!==scope||data.exp<=Date.now()/1000||data.exp>Date.now()/1000+901)throw new UnauthorizedException();return data;
 }
 async permit(data:z.infer<typeof grant>,kind:'exports'|'privacy'){
  if(!data.job||!data.lease)throw new UnauthorizedException();
  const sub='platform-service',scope=kind==='exports'?'export-participant':'erasure-participant';
  const body=Buffer.from(JSON.stringify({sub,scope,exp:Math.floor(Date.now()/1000)+30})).toString('base64url');
  const signature=createHmac('sha256',process.env.TOKEN_SECRET??'').update(body).digest('base64url');
  try{
   const url=new URL(trustedServiceUrl(process.env.PRICING_SESSION_URL??''));url.pathname='/internal/'+kind+'/permit';
   const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(2500),headers:{'Content-Type':'application/json',Authorization:'Bearer '+body+'.'+signature},body:JSON.stringify({service:'platform',job:data.job,lease:data.lease,account:data.account})});
   if(!response.ok)throw Error();const permit=await response.json();
   if(kind==='privacy'?permit?.authorized!==true:!Number.isSafeInteger(permit?.expiresAt)||permit.expiresAt<=Date.now())throw Error();
   return permit;
  }catch{throw new ServiceUnavailableException('Privacy authority unavailable');}
 }
}
@Controller('internal')
export class PrivacyController {
 constructor(private privacy:PlatformPrivacy,private auth:PrivacyAuthority,@Optional() private cleanup?:ProviderCleanup){}
 @Get('privacy-export') async export(@Headers('authorization') header?:string){const a=this.auth.read(header,'privacy-service','privacy-export');return this.privacy.export(a.account);}
 @Post('privacy-export/snapshot') async snapshot(@Body() body:any,@Headers('authorization') header?:string){const a=this.auth.read(header,'export-coordinator','export-snapshot'),p=await this.auth.permit(a,'exports');return this.privacy.snapshot(a.account,a.job!,body?.key,body?.page,p.expiresAt);}
 @Post('privacy-erasure/check') async check(@Headers('authorization') header?:string){
  const a=this.auth.read(header,'privacy-coordinator','privacy-erasure-check');return this.privacy.ready(a.account,undefined,Boolean(this.cleanup));
 }
 @Post('privacy-erasure/erase') async erase(@Headers('authorization') header?:string){
  const a=this.auth.read(header,'privacy-coordinator','privacy-erasure');await this.auth.permit(a,'privacy');
  const ready=await this.privacy.ready(a.account,undefined,Boolean(this.cleanup));
  if(!ready.ready)throw new ConflictException(ready.reason);
  if(this.cleanup&&await this.cleanup.billing(a.account)){
   await this.auth.permit(a,'privacy');
   return {service:'platform',job:a.job,cleanupProgress:true};
  }
  await this.auth.permit(a,'privacy');
  return this.privacy.erase(a.account,a.job!);
 }
}

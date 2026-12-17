import { Injectable, OnModuleDestroy, ServiceUnavailableException, BadRequestException, ConflictException } from '@nestjs/common';
import Redis from 'ioredis';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Database } from './database';
import { BillingReminderTransport } from './billing-reminders';
import { providerJson } from './provider-json';
import { trustEnvironment } from './trust-policy';

export interface OtpProvider {
  send(phone:string,code:string,channel:'WHATSAPP'|'SMS'|'VOICE'):Promise<string>;
}
function endpoint(value:string) {
  const url=new URL(value);
  if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error('HTTPS messaging endpoint required');
  return url;
}
@Injectable()
export class OtpDelivery implements OtpProvider {
  async send(phone:string,code:string,channel:'WHATSAPP'|'SMS'|'VOICE'):Promise<string>{
    if(channel==='WHATSAPP'&&process.env.OTP_WHATSAPP_PROVIDER==='META'){
      const url=endpoint(process.env.OTP_META_URL??'');
      if(url.hostname!=='graph.facebook.com'||!process.env.OTP_META_TOKEN||!process.env.OTP_META_TEMPLATE||!process.env.OTP_META_LANGUAGE)
        throw Error('WhatsApp authentication template is not configured');
      const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{Authorization:'Bearer '+process.env.OTP_META_TOKEN,'Content-Type':'application/json'},
        body:JSON.stringify({messaging_product:'whatsapp',to:phone.slice(1),type:'template',template:{
          name:process.env.OTP_META_TEMPLATE,language:{code:process.env.OTP_META_LANGUAGE},
          components:[{type:'body',parameters:[{type:'text',text:code}]},
            {type:'button',sub_type:'url',index:'0',parameters:[{type:'text',text:code}]}]}})});
      const result=await providerJson(response,65536) as {messages?:Array<{id:string}>};
      if(!response.ok||typeof result.messages?.[0]?.id!=='string')throw Error('Messaging request failed');
      return result.messages[0].id;
    }
    const url=endpoint(process.env.OTP_TERMII_URL??'');
    const approved=(process.env.OTP_TERMII_ALLOWED_HOSTS??'').split(',');
    if(!approved.includes(url.hostname)||url.pathname!=='/api/sms/send'||!process.env.OTP_TERMII_KEY||!process.env.OTP_TERMII_SENDER)
      throw Error('Termii messaging is not configured');
    const text=channel==='VOICE'?code.split('').join(' '):code;
    const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},
      body:JSON.stringify({api_key:process.env.OTP_TERMII_KEY,to:phone.slice(1),from:process.env.OTP_TERMII_SENDER,
        sms:'Your DexxaDate verification code is '+text+'. It expires in 5 minutes. Never share it.',
        type:'plain',channel:channel==='SMS'?'dnd':channel.toLowerCase()})});
    const result=await providerJson(response,65536) as {message_id?:string;code?:string};
    if(!response.ok||typeof result.message_id!=='string')throw Error('Messaging request failed');
    return result.message_id;
  }
}
@Injectable()
export class ContactVerification implements OnModuleDestroy {
  private redis:Redis;
  private key:string;
  constructor(private db:Database,private delivery:OtpDelivery,private account:BillingReminderTransport){
    this.key=process.env.OTP_HASH_KEY??'';
    if(this.key.length<48||!process.env.TRUST_REDIS_URL)throw Error('Contact verification is not configured');
    this.redis=new Redis(process.env.TRUST_REDIS_URL,{maxRetriesPerRequest:1,enableOfflineQueue:false});
    this.redis.on('error',()=>{});
  }
  digest(value:string){return createHmac('sha256',this.key).update(value).digest();}
  async request(memberId:string,phone:string,ip:string,device:string){
    if(!/^\+[1-9]\d{7,14}$/.test(phone)||!/^\S{16,200}$/.test(device))throw new BadRequestException('Use an international phone number and this device identifier');
    const member=await this.account.member(memberId);
    if(!member.active)throw new ConflictException('Account unavailable');
    const domain=member.email?.split('@')[1]?.toLowerCase();
    if(domain&&await this.db.blockedEmailDomain.findUnique({where:{domain}}))throw new BadRequestException('Use a personal email address');
    const target=this.digest('phone:'+phone);
    const keys=['phone:'+phone,'ip:'+ip,'device:'+device,'member:'+memberId]
      .map(value=>'solace:otp:'+this.digest(value).toString('hex'));
    let allowed:number;
    try{
      allowed=Number(await this.redis.eval(
        "if redis.call('EXISTS',KEYS[5])==1 then return -1 end; for i=1,4 do if tonumber(redis.call('GET',KEYS[i]) or '0')>=tonumber(ARGV[i]) then return -2 end end; local n=0; for i=1,4 do local v=redis.call('INCR',KEYS[i]); if v==1 then redis.call('EXPIRE',KEYS[i],3600) end; if i==1 then n=v end end; local delays={60,120,300,900}; redis.call('SET',KEYS[5],'1','EX',delays[math.min(n,4)]); return n",
        5,...keys,keys[0]+':cooldown',5,20,5,5));
    }catch{throw new ServiceUnavailableException('Please try verification again shortly');}
    if(allowed<0)throw new ConflictException('Please wait before requesting another code');
    const id=randomUUID(),code=randomInt(0,1000000).toString().padStart(6,'0');
    await this.db.$transaction(async tx=>{
      await tx.contactChallenge.updateMany({where:{memberId,usedAt:null,invalidatedAt:null},data:{invalidatedAt:new Date()}});
      await tx.contactChallenge.create({data:{id,memberId,channel:'WHATSAPP',provider:'TERMII',targetDigest:target,
        proofDigest:this.digest(id+':'+code),keyVersion:'v1',maxAttempts:5,expiresAt:new Date(Date.now()+300000)}});
    });
    const configured=(process.env.OTP_CHANNELS??'').split(',');
    for(const channel of ['WHATSAPP','SMS','VOICE'] as const){
      if(!configured.includes(channel))continue;
      try{
        await this.delivery.send(phone,code,channel);
        await this.db.contactChallenge.update({where:{id},data:{channel,provider:channel==='WHATSAPP'&&process.env.OTP_WHATSAPP_PROVIDER==='META'?'WHATSAPP_CLOUD':'TERMII'}});
        return {challengeId:id,channel,expiresIn:300};
      }catch{
        // All channels use this same code. A delayed first delivery cannot create a second valid proof.
      }
    }
    await this.db.contactChallenge.update({where:{id},data:{invalidatedAt:new Date()}});
    throw new ServiceUnavailableException('We could not send your code. Please try again later');
  }
  async verify(memberId:string,id:string,code:string){
    const result=await this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM contact_challenges WHERE id=${id}::uuid FOR UPDATE`;
      const challenge=await tx.contactChallenge.findFirst({where:{id,memberId}});
      if(!challenge||challenge.usedAt||challenge.invalidatedAt||challenge.expiresAt<=new Date()||challenge.attempts>=challenge.maxAttempts)return false;
      await tx.contactChallenge.update({where:{id},data:{attempts:{increment:1}}});
      const digest=this.digest(id+':'+code);
      if(!timingSafeEqual(Buffer.from(challenge.proofDigest),digest)){
        if(challenge.attempts+1>=challenge.maxAttempts)await tx.trustRiskSignal.createMany({data:[{memberId,kind:'OTP_FAILURE',sourceEventId:id,score:20,policyVersion:'v1',expiresAt:new Date(Date.now()+86400000)}],skipDuplicates:true});
        return false;
      }
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${Buffer.from(challenge.targetDigest).toString('hex')},0))::text`;
      const owner=await tx.memberPhoneProof.findUnique({where:{targetDigest:challenge.targetDigest}});
      if(owner&&owner.memberId!==memberId){
        await tx.contactChallenge.update({where:{id},data:{invalidatedAt:new Date()}});
        return false;
      }
      await tx.memberPhoneProof.upsert({where:{memberId},create:{memberId,targetDigest:challenge.targetDigest},
        update:{targetDigest:challenge.targetDigest,verifiedAt:new Date()}});
      await tx.contactChallenge.update({where:{id},data:{usedAt:new Date()}});
      return true;
    });
    if(!result)throw new BadRequestException('The code is invalid or expired');
    return this.status(memberId);
  }
  async status(memberId:string){
    const [phone,account]=await Promise.all([this.db.memberPhoneProof.findUnique({where:{memberId}}),this.account.member(memberId)]);
    const passed=Boolean(phone&&account.active&&account.emailVerified);
    await this.db.memberVerification.upsert({where:{memberId_tier:{memberId,tier:'CONTACT'}},
      create:{memberId,environment:trustEnvironment(),tier:'CONTACT',outcome:passed?'PASSED':'PENDING'},
      update:{environment:trustEnvironment(),outcome:passed?'PASSED':'PENDING',version:{increment:1},decidedAt:passed?new Date():null}});
    return {emailVerified:account.emailVerified,phoneVerified:Boolean(phone),complete:passed};
  }
  onModuleDestroy(){this.redis.disconnect();}
}

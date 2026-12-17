import { Injectable, OnModuleDestroy, UnauthorizedException } from '@nestjs/common';
import { createCipheriv,createDecipheriv,randomBytes,createHash } from 'node:crypto';
import Redis from 'ioredis';
@Injectable()
export class CameraTickets implements OnModuleDestroy {
  private redis:Redis;private key:Buffer;
  constructor(){
    const hex=process.env.TRUST_HANDOFF_KEY??'';
    if(!/^[a-fA-F0-9]{64}$/.test(hex)||!process.env.TRUST_REDIS_URL)throw Error('Camera handoff encryption is required');
    this.key=Buffer.from(hex,'hex');this.redis=new Redis(process.env.TRUST_REDIS_URL,{maxRetriesPerRequest:1,enableOfflineQueue:false});this.redis.on('error',()=>{});
  }
  async issue(authorization:string,purpose:'CAMERA'|'IDENTITY'='CAMERA'){
    if(!/^Bearer \S{1,8192}$/.test(authorization))throw new UnauthorizedException();
    const ticket=randomBytes(32).toString('base64url'),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,iv);
    cipher.setAAD(Buffer.from(ticket));const bytes=Buffer.concat([cipher.update(JSON.stringify({authorization,purpose})),cipher.final()]);
    const encrypted=Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');
    await this.redis.set('solace:camera:'+createHash('sha256').update(ticket).digest('hex'),encrypted,'EX',60);
    return {ticket,expiresIn:60};
  }
  async consume(ticket:string){
    if(!/^[A-Za-z0-9_-]{43}$/.test(ticket))throw new UnauthorizedException();
    const value=await this.redis.getdel('solace:camera:'+createHash('sha256').update(ticket).digest('hex'));
    if(!value)throw new UnauthorizedException('Camera link expired');
    const bytes=Buffer.from(value,'base64'),decipher=createDecipheriv('aes-256-gcm',this.key,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(ticket));decipher.setAuthTag(bytes.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8')) as {authorization:string;purpose:'CAMERA'|'IDENTITY'};
  }
  onModuleDestroy(){this.redis.disconnect();}
}

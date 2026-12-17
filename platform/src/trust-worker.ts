import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Database } from './database';
import { PhotoVerification } from './photo-verification';
import { IdentityVerification } from './identity-verification';
@Injectable()
export class TrustWorker implements OnModuleInit,OnModuleDestroy {
  private timer?:ReturnType<typeof setInterval>;private running=false;
  constructor(private db:Database,private photos:PhotoVerification,private identity:IdentityVerification){}
  onModuleInit(){if(process.env.TRUST_WORKER_ENABLED==='true'){this.timer=setInterval(()=>void this.tick(),15000);this.timer.unref();}}
  async tick(){
    if(this.running)return;this.running=true;
    try{
      await this.photos.cleanup();await this.identity.tick();
      await this.db.contactChallenge.deleteMany({where:{expiresAt:{lt:new Date(Date.now()-86400000)}}});
      await this.db.trustRiskSignal.deleteMany({where:{expiresAt:{lt:new Date()}}});
      await this.db.memberVerification.updateMany({where:{outcome:'PASSED',expiresAt:{lt:new Date()}},data:{outcome:'EXPIRED',version:{increment:1}}});
    }catch{console.error(JSON.stringify({event:'trust.worker.failed'}));}finally{this.running=false;}
  }
  onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
}

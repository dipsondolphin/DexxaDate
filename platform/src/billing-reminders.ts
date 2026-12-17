import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import { Database } from './database';
import { open } from './billing-crypto';
import { trustedServiceUrl } from './service-url';

const notices: Record<string, {subject:string; text:string}> = {
  PAYMENT_FAILED: {subject:'Your membership payment needs attention',text:'We could not renew your membership. Open Billing in DexxaDate to review your payment method and membership.'},
  PAYMENT_RETRY_FAILED: {subject:'Your membership payment still needs attention',text:'Your membership payment was unsuccessful. Open Billing in DexxaDate to review your membership.'},
  PAYMENT_RECOVERED: {subject:'Your membership payment was confirmed',text:'Your membership payment was confirmed. You can review your membership in Billing.'},
};

@Injectable()
export class BillingReminderTransport {
  private google = new GoogleAuth({scopes:['https://www.googleapis.com/auth/firebase.messaging']});
  async member(memberId: string): Promise<{active:boolean; emailVerified:boolean; email:string|null}> {
    const url=trustedServiceUrl(process.env.BILLING_CUSTOMER_URL ?? '');
    const key=process.env.TOKEN_SECRET ?? '';
    if(key.length<48)throw Error('Invalid member authority credentials');
    const body=Buffer.from(JSON.stringify({sub:'membership-service',scope:'billing-customer',account:memberId,
      exp:Math.floor(Date.now()/1000)+30})).toString('base64url');
    const signature=createHmac('sha256',key).update(body).digest('base64url');
    const response=await fetch(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+body+'.'+signature,
      'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
    const value=await response.json() as Record<string,unknown>;
    if(!response.ok||value.account!==memberId||typeof value.active!=='boolean')throw Error('Member authority unavailable');
    return {active:value.active,emailVerified:value.emailVerified===true,email:typeof value.email==='string'?value.email:null};
  }
  async email(id:string,to:string,notice:{subject:string;text:string}) {
    const url=process.env.BILLING_RESEND_URL;
    if(url!=='https://api.resend.com/emails'||!process.env.BILLING_RESEND_KEY||!process.env.BILLING_EMAIL_FROM)throw Error('Email transport unavailable');
    const response=await fetch(url,{method:'POST',redirect:'error',headers:{
      Authorization:'Bearer '+process.env.BILLING_RESEND_KEY,'Content-Type':'application/json','Idempotency-Key':'dexxadate-billing/'+id},
      body:JSON.stringify({from:process.env.BILLING_EMAIL_FROM,to:[to],...notice}),signal:AbortSignal.timeout(8000)});
    const value=await response.json() as {id?:unknown};
    if(!response.ok||typeof value.id!=='string')throw Error('Email receipt unavailable');
    return value.id;
  }
  async push(id:string,token:string,notice:{subject:string;text:string}) {
    const project=process.env.BILLING_FCM_PROJECT_ID ?? '';
    if(!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(project)||process.env.BILLING_FCM_ORIGIN!=='https://fcm.googleapis.com')throw Error('Push transport unavailable');
    const access=await this.google.getAccessToken();
    if(!access)throw Error('Push authorization unavailable');
    const response=await fetch(process.env.BILLING_FCM_ORIGIN+'/v1/projects/'+project+'/messages:send',{
      method:'POST',redirect:'error',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},
      body:JSON.stringify({message:{token,notification:{title:notice.subject,body:notice.text},data:{billingReminderId:id},
        android:{notification:{tag:id}},apns:{headers:{'apns-collapse-id':id}}}}),signal:AbortSignal.timeout(8000)});
    const value=await response.json() as {name?:unknown};
    if(!response.ok||typeof value.name!=='string')throw Error('Push receipt unavailable');
    return value.name;
  }
}

@Injectable()
export class BillingReminderDelivery implements OnModuleDestroy {
  private running=false;
  private stopped=false;
  constructor(private db:Database,private transport:BillingReminderTransport) {}
  async tick() {
    if(this.running||this.stopped||process.env.BILLING_REMINDERS_ENABLED!=='true')return;
    this.running=true;
    try {
      const now=new Date();
      const rows=await this.db.billingReminder.findMany({where:{deliveredAt:null,cancelledAt:null,dueAt:{lte:now},
        OR:[{leaseUntil:null},{leaseUntil:{lt:now}}],entitlement:{environment:process.env.BILLING_ENVIRONMENT==='LIVE'?'LIVE':'SANDBOX'}},
        orderBy:{dueAt:'asc'},take:20,include:{entitlement:true}});
      for(const row of rows){
        if(Date.now()-+row.createdAt>20*3600000||row.attempts>=5){
          await this.db.billingReminder.updateMany({where:{id:row.id,deliveredAt:null},data:{cancelledAt:new Date()}});
          continue;
        }
        const leaseToken=randomUUID();
        const claim=await this.db.billingReminder.updateMany({where:{id:row.id,deliveredAt:null,cancelledAt:null,
          OR:[{leaseUntil:null},{leaseUntil:{lt:now}}]},data:{leaseToken,leaseUntil:new Date(Date.now()+180000)}});
        if(!claim.count)continue;
        try{
          const notice=notices[row.messageType];
          if(!notice)throw Error('Unknown reminder');
          const member=await this.transport.member(row.memberId);
          const current=await this.db.entitlement.findUniqueOrThrow({where:{id:row.entitlementId}});
          if(!member.active||row.messageType!=='PAYMENT_RECOVERED'&&current.state!=='GRACE'){
            await this.db.billingReminder.updateMany({where:{id:row.id,leaseToken},data:{cancelledAt:new Date()}});
            continue;
          }
          let receipt:string;
          if(row.channel==='EMAIL'){
            if(!member.emailVerified||!member.email)throw Error('Verified recipient required');
            await this.attempt(row.id,leaseToken);
            receipt=await this.transport.email(row.id,member.email,notice);
          }else if(row.channel==='PUSH'){
            const devices=await this.db.billingPushDevice.findMany({where:{memberId:row.memberId,environment:row.entitlement.environment,revokedAt:null},take:10});
            if(!devices.length)throw Error('Push recipient unavailable');
            await this.attempt(row.id,leaseToken);
            const receipts=[];
            for(const device of devices){
              const active=await this.db.billingPushDevice.findFirst({where:{id:device.id,memberId:row.memberId,revokedAt:null}});
              if(active)receipts.push(await this.transport.push(row.id,open(active.tokenCipher),notice));
            }
            if(!receipts.length)throw Error('Push permission withdrawn');
            receipt=receipts.join(',');
          }else throw Error('Unknown reminder channel');
          await this.db.billingReminder.updateMany({where:{id:row.id,leaseToken},data:{deliveredAt:new Date(),providerReceipt:receipt}});
        }catch{
          await this.db.billingReminder.updateMany({where:{id:row.id,leaseToken},data:{dueAt:new Date(Date.now()+60000*2**row.attempts)}});
        }finally{
          await this.db.billingReminder.updateMany({where:{id:row.id,leaseToken},data:{leaseToken:null,leaseUntil:null}});
        }
      }
    }finally{this.running=false;}
  }
  private async attempt(id:string,leaseToken:string) {
    const result=await this.db.billingReminder.updateMany({where:{id,leaseToken,leaseUntil:{gt:new Date()}},data:{attempts:{increment:1}}});
    if(result.count!==1)throw Error('Reminder lease expired');
  }
  onModuleDestroy() {this.stopped=true;}
}

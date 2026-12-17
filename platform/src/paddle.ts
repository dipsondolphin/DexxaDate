import { createHmac } from 'node:crypto';
import { PaymentProvider, CheckoutInput, RefundInput, VerifiedTransaction, ManagedSubscription, ProviderError } from './payment-provider';
import { billingEnvironment } from './billing-events.policy';
import { providerJson } from './provider-json';
import { secureEqual } from './identity-provider';
function ref(value:unknown,prefix:string){if(typeof value!=='string'||!new RegExp('^'+prefix+'_[a-z0-9]{26}$').test(value))throw new ProviderError('Invalid Paddle reference');return value;}
function amount(value:unknown){if(typeof value!=='string'||!/^\d{1,18}$/.test(value))throw new ProviderError('Invalid Paddle amount');return BigInt(value);}
export class PaddleAdapter implements PaymentProvider {
  readonly source='PADDLE' as const;readonly recurringStrategy='provider-managed' as const;
  private origin:string;
  constructor(){
    this.origin=process.env.PADDLE_API_ORIGIN??'';
    if(this.origin!==(billingEnvironment()==='SANDBOX'?'https://sandbox-api.paddle.com':'https://api.paddle.com')||!process.env.PADDLE_SECRET_KEY)throw Error('Paddle environment mismatch');
  }
  private async api(path:string,body?:unknown){
    let response:Response;
    try{response=await fetch(this.origin+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+process.env.PADDLE_SECRET_KEY,'Content-Type':'application/json','Paddle-Version':'1'},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(15000)});}
    catch{throw new ProviderError('Paddle request failed',body!==undefined,true);}
    if(!response.ok){await response.body?.cancel();throw new ProviderError('Paddle request failed',body!==undefined&&response.status>=500,response.status===429||response.status>=500);}
    try{const result=await providerJson(response,262144) as any;if(!result.data)throw Error();return result.data;}
    catch{throw new ProviderError('Invalid Paddle response',body!==undefined);}
  }
  async verifyPlan(input:{planCode:string;amountMinor:bigint;currency:string;intervalMonths:number}){
    const p=await this.api('/prices/'+ref(input.planCode,'pri'));
    const months=p.billing_cycle?(p.billing_cycle.interval==='year'?p.billing_cycle.frequency*12:p.billing_cycle.interval==='month'?p.billing_cycle.frequency:-1):0;
    if(p.status!=='active'||amount(p.unit_price?.amount)!==input.amountMinor||p.unit_price?.currency_code!==input.currency||months!==input.intervalMonths||p.tax_mode!=='internal')throw new ProviderError('Paddle catalogue mismatch');
  }
  async createCheckout(input:CheckoutInput){
    if(!input.planCode||input.method!=='card')throw new ProviderError('Paddle price and card checkout required');
    const t=await this.api('/transactions',{items:[{price_id:ref(input.planCode,'pri'),quantity:1}],collection_mode:'automatic',currency_code:input.currency,
      custom_data:{...input.metadata,merchantReference:input.reference}});
    const url=new URL(t.checkout?.url??'');
    const approved=new URL(process.env.PADDLE_CHECKOUT_ORIGIN??'');
    if(url.protocol!=='https:'||url.origin!==approved.origin||approved.protocol!=='https:')throw new ProviderError('Unapproved Paddle checkout origin',true);
    return {reference:input.reference,providerReference:ref(t.id,'txn'),url:url.href};
  }
  async managedSubscription(reference:string):Promise<ManagedSubscription>{
    const s=await this.api('/subscriptions/'+ref(reference,'sub'));
    if(s.items?.length!==1||s.items[0].quantity!==1||!s.current_billing_period)throw new ProviderError('Unsupported Paddle subscription');
    const periodStart=new Date(s.current_billing_period.starts_at),periodEnd=new Date(s.current_billing_period.ends_at);
    if(!Number.isFinite(+periodStart)||!Number.isFinite(+periodEnd)||periodEnd<=periodStart)throw new ProviderError('Invalid Paddle billing period');
    return {id:ref(s.id,'sub'),customerCode:ref(s.customer_id,'ctm'),planCode:ref(s.items[0].price.id,'pri'),environment:billingEnvironment(),status:s.status,
      periodStart,periodEnd,autoRenews:s.scheduled_change?.action!=='cancel'&&s.status!=='canceled'};
  }
  async verify(reference:string):Promise<VerifiedTransaction>{
    const t=await this.api('/transactions/'+ref(reference,'txn'));
    if(t.id!==reference||t.items?.length!==1||t.items[0].quantity!==1)throw new ProviderError('Paddle checkout mismatch');
    const customer=await this.api('/customers/'+ref(t.customer_id,'ctm'));
    const managed=t.subscription_id?await this.managedSubscription(t.subscription_id):undefined;
    return {reference,providerId:reference,status:t.status==='completed'?'success':'pending',environment:billingEnvironment(),
      amountMinor:amount(t.details?.totals?.grand_total),currency:t.currency_code,paidAt:t.status==='completed'?new Date(t.billed_at):null,
      email:customer.email,customerCode:t.customer_id,metadata:t.custom_data??{},authorizationCode:null,reusable:false,planCode:t.items[0].price.id,managedSubscription:managed};
  }
  handleWebhook(raw:Buffer,signature:string){
    const ts=/\bts=(\d+)\b/.exec(signature)?.[1],signatures=[...signature.matchAll(/\bh1=([a-f0-9]{64})\b/g)].map(m=>m[1]),key=process.env.PADDLE_WEBHOOK_SECRET??'';
    if(!ts||key.length<24||Math.abs(Date.now()/1000-Number(ts))>5)throw new ProviderError('Invalid Paddle signature');
    const expected=createHmac('sha256',key).update(ts+':').update(raw).digest('hex');
    if(!signatures.some(s=>secureEqual(expected,s)))throw new ProviderError('Invalid Paddle signature');
    const event=JSON.parse(raw.toString('utf8')),d=event.data;
    if(typeof event.event_id!=='string'||typeof event.event_type!=='string'||!d)throw new ProviderError('Invalid Paddle event');
    return {eventId:event.event_id,eventType:event.event_type,data:{reference:event.event_type.startsWith('transaction.')?d.id:undefined,
      subscriptionCode:event.event_type.startsWith('subscription.')?d.id:d.subscription_id,
      refundId:event.event_type.startsWith('adjustment.')&&d.action==='refund'?d.id:undefined,
      disputeId:event.event_type.startsWith('adjustment.')&&['chargeback','chargeback_reverse','chargeback_warning'].includes(d.action)?d.id:undefined,domain:billingEnvironment()==='LIVE'?'live':'test'}};
  }
  async refund(input:RefundInput){
    const t=await this.api('/transactions/'+ref(input.reference,'txn'));
    const total=amount(t.details?.totals?.grand_total),lines=t.details?.line_items;
    if(t.currency_code!==input.currency||input.amountMinor<=0n||input.amountMinor>total||lines?.length!==1)throw new ProviderError('Paddle refund requires a single matching item');
    const r=await this.api('/adjustments',{action:'refund',transaction_id:t.id,reason:'Member refund '+(input.refundReference??''),
      ...(input.amountMinor===total?{type:'full'}:{type:'partial',tax_mode:'internal',items:[{item_id:lines[0].id,type:'partial',amount:input.amountMinor.toString()}]})});
    return {id:ref(r.id,'adj'),status:r.status};
  }
  private async adjustment(reference:string){const rows=await this.api('/adjustments?id='+ref(reference,'adj'));if(!Array.isArray(rows)||rows.length!==1||rows[0].id!==reference)throw new ProviderError('Paddle adjustment unavailable');return rows[0];}
  async fetchRefund(reference:string){const r=await this.adjustment(reference);if(r.action!=='refund')throw new ProviderError('Not a refund');return {id:r.id,status:r.status==='approved'?'processed':r.status,
    providerId:ref(r.transaction_id,'txn'),amountMinor:amount(r.totals?.total),currency:r.currency_code};}
  async fetchDispute(reference:string){const r=await this.adjustment(reference);if(!['chargeback','chargeback_reverse','chargeback_warning'].includes(r.action))throw new ProviderError('Not a dispute');return {id:r.id,status:r.status,providerId:ref(r.transaction_id,'txn'),
    amountMinor:amount(r.totals?.total),currency:r.currency_code,resolution:r.action==='chargeback_reverse'?'merchant-accepted':null};}
  async cancelSubscription(input:{code:string}){await this.api('/subscriptions/'+ref(input.code,'sub')+'/cancel',{effective_from:'next_billing_period'});}
  async renewalStopped(reference:string,customer:string){
    const subscription=await this.api('/subscriptions/'+ref(reference,'sub'));
    if(subscription.id!==reference||subscription.customer_id!==customer)throw new ProviderError('Subscription owner mismatch');
    return subscription.status==='canceled'||subscription.scheduled_change?.action==='cancel';
  }
  async chargeAuthorization():Promise<VerifiedTransaction>{throw new ProviderError('Paddle manages recurring billing; merchant retries are disabled');}
  async fetchSubscription(reference:string){const s=await this.managedSubscription(reference);return {code:s.id,emailToken:'',status:s.status,planCode:s.planCode,email:'',customerCode:s.customerCode,nextPaymentDate:s.periodEnd,createdAt:s.periodStart};}
}

import Stripe from 'stripe';
import { PaymentProvider, CheckoutInput, RefundInput, VerifiedTransaction, ManagedSubscription, ProviderError } from './payment-provider';
import { billingEnvironment } from './billing-events.policy';
function id(value:any):string {const v=typeof value==='string'?value:value?.id;if(typeof v!=='string'||!/^[a-z]+_[A-Za-z0-9_]+$/.test(v))throw new ProviderError('Invalid Stripe reference');return v;}
function minor(value:unknown){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new ProviderError('Invalid Stripe amount');return BigInt(value);}
export class StripeAdapter implements PaymentProvider {
  readonly source='STRIPE' as const;readonly recurringStrategy='provider-managed' as const;
  private client:Stripe;
  constructor(client?:Stripe){
    const key=process.env.STRIPE_SECRET_KEY??'';
    if(!client&&(!key.startsWith(billingEnvironment()==='SANDBOX'?'sk_test_':'sk_live_')||!process.env.STRIPE_API_VERSION))throw Error('Stripe environment and pinned API version required');
    this.client=client??new Stripe(key,{apiVersion:process.env.STRIPE_API_VERSION as any,maxNetworkRetries:1,timeout:15000});
  }
  private mode(live:boolean){if(live!==(billingEnvironment()==='LIVE'))throw new ProviderError('Wrong Stripe environment');}
  private async run<T>(action:()=>Promise<T>,mutates=false):Promise<T>{try{return await action();}catch(error){if(error instanceof ProviderError)throw error;
    const code=(error as any)?.statusCode;throw new ProviderError('Stripe request failed',mutates&&(!code||code>=500),!code||code===429||code>=500);}}
  async verifyPlan(input:{planCode:string;amountMinor:bigint;currency:string;intervalMonths:number}){
    const price=await this.run(()=>this.client.prices.retrieve(id(input.planCode)));this.mode(price.livemode);
    const interval=price.recurring?(price.recurring.interval==='year'?price.recurring.interval_count*12:price.recurring.interval==='month'?price.recurring.interval_count:-1):0;
    if(!price.active||minor(price.unit_amount)!==input.amountMinor||price.currency.toUpperCase()!==input.currency||interval!==input.intervalMonths||price.billing_scheme!=='per_unit')throw new ProviderError('Stripe catalogue mismatch');
  }
  async createCheckout(input:CheckoutInput){
    if(!input.planCode||input.method!=='card')throw new ProviderError('Stripe price and card method required');
    const price=await this.run(()=>this.client.prices.retrieve(id(input.planCode)));this.mode(price.livemode);
    if(minor(price.unit_amount)!==input.amountMinor||price.currency.toUpperCase()!==input.currency)throw new ProviderError('Stripe price mismatch');
    const returnUrl=new URL(process.env.STRIPE_RETURN_URL??'');if(returnUrl.protocol!=='https:')throw new ProviderError('HTTPS checkout return required');
    const metadata={...input.metadata,merchantReference:input.reference};
    const session=await this.run(()=>this.client.checkout.sessions.create({mode:price.recurring?'subscription':'payment',managed_payments:{enabled:false},
      client_reference_id:input.reference,customer_email:input.email,line_items:[{price:input.planCode!,quantity:1}],
      success_url:returnUrl.href,cancel_url:returnUrl.href,metadata,
      ...(price.recurring?{subscription_data:{metadata}}:{payment_intent_data:{metadata}})}, {idempotencyKey:input.reference}),true);
    this.mode(session.livemode);
    if(!session.url||new URL(session.url).hostname!=='checkout.stripe.com')throw new ProviderError('Stripe checkout unavailable',true);
    return {reference:input.reference,providerReference:session.id,url:session.url};
  }
  async managedSubscription(reference:string):Promise<ManagedSubscription>{
    const sub=await this.run(()=>this.client.subscriptions.retrieve(id(reference),{expand:['latest_invoice']}));this.mode(sub.livemode);
    const item=sub.items.data[0];if(!item||sub.items.data.length!==1||item.quantity!==1)throw new ProviderError('Unsupported subscription items');
    const invoice=typeof sub.latest_invoice==='object'?sub.latest_invoice:null;
    const status=sub.status==='active'&&(!invoice||invoice.status!=='paid')?'past_due':sub.status;
    return {id:sub.id,customerCode:id(sub.customer),environment:billingEnvironment(),planCode:item.price.id,status,
      periodStart:new Date(item.current_period_start*1000),periodEnd:new Date(item.current_period_end*1000),autoRenews:!sub.cancel_at_period_end&&sub.status!=='canceled'};
  }
  private async paymentIntent(session:Stripe.Checkout.Session){
    if(session.payment_intent)return id(session.payment_intent);
    if(session.invoice){
      const payments=await this.run(()=>this.client.invoicePayments.list({invoice:id(session.invoice),status:'paid',limit:2}));
      if(payments.data.length===1&&payments.data[0].payment.type==='payment_intent'&&payments.data[0].amount_paid===session.amount_total)return id(payments.data[0].payment.payment_intent);
    }
    throw new ProviderError('Stripe payment requires reconciliation');
  }
  async verify(reference:string):Promise<VerifiedTransaction>{
    const session=await this.run(()=>this.client.checkout.sessions.retrieve(id(reference),{expand:['line_items','invoice']}));this.mode(session.livemode);
    if(session.id!==reference||session.line_items?.data.length!==1||session.line_items.data[0].quantity!==1)throw new ProviderError('Stripe checkout mismatch');
    const managed=session.subscription?await this.managedSubscription(id(session.subscription)):undefined;
    const invoice=typeof session.invoice==='object'?session.invoice:null;
    return {reference,status:session.payment_status==='paid'&&session.status==='complete'?'success':'pending',environment:billingEnvironment(),
      amountMinor:minor(session.amount_total),currency:session.currency!.toUpperCase(),providerId:session.payment_status==='paid'?await this.paymentIntent(session):session.id,
      paidAt:session.payment_status==='paid'?new Date((invoice?.status_transitions?.paid_at??session.created)*1000):null,
      email:session.customer_details?.email??session.customer_email??'',customerCode:session.customer?id(session.customer):'',metadata:session.metadata??{},
      authorizationCode:null,reusable:false,planCode:session.line_items!.data[0].price?.id??null,managedSubscription:managed};
  }
  handleWebhook(raw:Buffer,signature:string){
    const secret=process.env.STRIPE_WEBHOOK_SECRET??'';if(!secret.startsWith('whsec_'))throw new ProviderError('Stripe webhook unavailable');
    const event=this.client.webhooks.constructEvent(raw,signature,secret,300);this.mode(event.livemode);
    const object=event.data.object as any,type=event.type;
    return {eventId:event.id,eventType:type,data:{reference:type.startsWith('checkout.session.')?object.id:undefined,
      subscriptionCode:type.startsWith('customer.subscription.')?object.id:object.parent?.subscription_details?.subscription??object.subscription,
      refundId:type.startsWith('refund.')?object.id:undefined,disputeId:type.startsWith('charge.dispute.')?object.id:undefined,
      domain:event.livemode?'live':'test'}};
  }
  async refund(input:RefundInput){
    const session=await this.run(()=>this.client.checkout.sessions.retrieve(id(input.reference),{expand:['invoice']}));this.mode(session.livemode);
    const paymentIntent=await this.paymentIntent(session);
    if(input.amountMinor<=0n||input.amountMinor>BigInt(Number.MAX_SAFE_INTEGER))throw new ProviderError('Invalid refund amount');
    const refund=await this.run(()=>this.client.refunds.create({payment_intent:paymentIntent,amount:Number(input.amountMinor)},
      {idempotencyKey:input.refundReference}),true);
    return {id:refund.id,status:refund.status??'pending'};
  }
  async fetchRefund(reference:string){const r=await this.run(()=>this.client.refunds.retrieve(id(reference)));return {id:r.id,status:r.status==='succeeded'?'processed':r.status??'pending',providerId:id(r.payment_intent),amountMinor:minor(r.amount),currency:r.currency.toUpperCase()};}
  async fetchDispute(reference:string){const d=await this.run(()=>this.client.disputes.retrieve(id(reference)));return {id:d.id,status:d.status,providerId:id(d.payment_intent),amountMinor:minor(d.amount),currency:d.currency.toUpperCase(),resolution:d.status==='won'?'merchant-accepted':null};}
  async cancelSubscription(input:{code:string}){await this.run(()=>this.client.subscriptions.update(id(input.code),{cancel_at_period_end:true}),true);}
  async renewalStopped(reference:string,customer:string){
    const subscription=await this.run(()=>this.client.subscriptions.retrieve(id(reference)));this.mode(subscription.livemode);
    if(subscription.id!==reference||id(subscription.customer)!==customer)throw new ProviderError('Subscription owner mismatch');
    return subscription.status==='canceled'||subscription.cancel_at_period_end===true;
  }
  async chargeAuthorization():Promise<VerifiedTransaction>{throw new ProviderError('Stripe manages recurring billing; merchant retries are disabled');}
  async fetchSubscription(reference:string){const s=await this.managedSubscription(reference);return {code:s.id,emailToken:'',status:s.status,planCode:s.planCode,email:'',customerCode:s.customerCode,nextPaymentDate:s.periodEnd,createdAt:s.periodStart};}
}

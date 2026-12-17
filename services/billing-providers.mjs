import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {safeCheckoutUrl,usdMinor,validatePaid,paidInvoicePeriod} from './billing-domain.mjs';

const ref=(value,prefix)=>{if(typeof value!=='string'||!new RegExp('^'+prefix+'[A-Za-z0-9_-]{3,180}$').test(value))throw new DomainError(409,'Invalid provider reference');return value;};
const ownerMatches=(o,value)=>typeof value==='string'&&createHash('sha256').update('billing-owner:'+value).digest('hex')===o.owner_hash;
const metadata=value=>{if(typeof value==='string'){try{return JSON.parse(value);}catch{return{};}}return value||{};};
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function billingAdapters(config,{fetcher=fetch}={}){
 async function request(provider,path,{method='GET',body,idempotency}={}){
  const c=config.providers[provider];if(!c?.ready)throw new DomainError(503,'Payment provider is not activated');
  const root={stripe:'https://api.stripe.com/v1',paystack:'https://api.paystack.co',flutterwave:'https://api.flutterwave.com/v3'}[provider];
  let response;try{response=await fetcher(root+path,{method,redirect:'error',headers:{Authorization:'Bearer '+c.key,...(provider==='stripe'?{'Stripe-Version':'2026-10-28.endive'}:{}),...(body?{'Content-Type':provider==='stripe'?'application/x-www-form-urlencoded':'application/json'}:{}),...(idempotency?{[provider==='flutterwave'?'X-Idempotency-Key':'Idempotency-Key']:idempotency}:{})},body:body?(provider==='stripe'?body:JSON.stringify(body)):undefined,signal:AbortSignal.timeout(2500)});}catch{throw new DomainError(503,'Payment provider is temporarily unavailable');}
  if(!response.ok){await response.body?.cancel();throw new DomainError(503,'Payment provider request could not be completed');}
  const reader=response.body.getReader();let bytes=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>524288)throw Error();chunks.push(Buffer.from(value));}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{await reader.cancel().catch(()=>{});throw new DomainError(503,'Invalid payment provider response');}
 }
 function stripeMode(v,o){if(v.livemode!==(o.mode==='live'))throw new DomainError(409,'Payment mode mismatch');}
 function stripeBinding(s,o){stripeMode(s,o);if(s.client_reference_id!==o.id||s.metadata?.solace_order!==o.id||!ownerMatches(o,s.metadata?.solace_account)||s.mode!==(o.billing_mode==='recurring'?'subscription':'payment'))throw new DomainError(409,'Checkout does not match the authorized order');}
 async function subscription(o,id){const s=await request('stripe','/subscriptions/'+ref(id,'sub_'));stripeMode(s,o);if(s.metadata?.solace_order!==o.id||!ownerMatches(o,s.metadata?.solace_account)||o.provider_customer&&s.customer!==o.provider_customer)throw new DomainError(409,'Subscription does not match its owner');return s;}
 async function stripeInvoice(o,id,sub){
  const invoice=await request('stripe','/invoices/'+ref(id,'in_'));
  stripeMode(invoice,o);const subscriptionRef=invoice.parent?.subscription_details?.subscription;
  if(subscriptionRef!==sub.id||invoice.customer!==sub.customer||invoice.currency!=='usd'||invoice.amount_due!==o.amount)throw new DomainError(409,'Invoice does not match the authorized subscription');
  if(invoice.status!=='paid'||invoice.amount_paid!==o.amount)return{paid:false,payment:id,subscription:sub};
  if(invoice.lines?.has_more||invoice.lines?.data?.length!==1)throw new DomainError(409,'Unexpected invoice line items');const line=invoice.lines.data[0],priceId=line.pricing?.price_details?.price;
  const price=await request('stripe','/prices/'+ref(typeof priceId==='string'?priceId:priceId?.id,'price_'));
  if(price.currency!=='usd'||price.unit_amount!==o.amount||price.recurring?.interval!==(o.cycle==='annual'?'year':'month')||price.recurring?.interval_count!==1||line.quantity!==1||line.amount!==o.amount)throw new DomainError(409,'Invoice price does not match the authorized plan');
  const period=paidInvoicePeriod(line.period?.start,line.period?.end,o.cycle);
  return{paid:true,payment:invoice.id,amount:o.amount,currency:'USD',mode:o.mode,reference:o.id,paidAt:invoice.status_transitions?.paid_at*1000,...period,subscription:sub};
 }
 return{
  async create(o,email){
   if(o.provider==='stripe'){
    const b=new URLSearchParams({mode:o.billing_mode==='recurring'?'subscription':'payment',client_reference_id:o.id,customer_email:email,'metadata[solace_order]':o.id,'metadata[solace_account]':o.account,'line_items[0][quantity]':'1','line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(o.amount),'line_items[0][price_data][product_data][name]':'Solace '+o.plan,success_url:config.origin+'/#billing-return',cancel_url:config.origin+'/#billing-return'});
    b.set('managed_payments[enabled]','false');
    if(o.billing_mode==='recurring'){b.set('subscription_data[metadata][solace_order]',o.id);b.set('subscription_data[metadata][solace_account]',o.account);b.set('line_items[0][price_data][recurring][interval]',o.cycle==='annual'?'year':'month');}else{b.set('payment_intent_data[metadata][solace_order]',o.id);b.set('payment_intent_data[metadata][solace_account]',o.account);}
    const s=await request('stripe','/checkout/sessions',{method:'POST',body:b,idempotency:'solace-checkout-'+o.id});stripeBinding(s,o);return{reference:ref(s.id,'cs_'),url:safeCheckoutUrl('stripe',s.url)};
   }
   if(o.provider==='paystack'){
    const s=await request('paystack','/transaction/initialize',{method:'POST',body:{email,amount:o.amount,currency:'USD',reference:o.id,callback_url:config.origin+'/#billing-return',metadata:JSON.stringify({solace_order:o.id,solace_account:o.account})}});if(s.status!==true||s.data?.reference!==o.id)throw new DomainError(409,'Provider reference mismatch');return{reference:o.id,url:safeCheckoutUrl('paystack',s.data.authorization_url)};
   }
   const s=await request('flutterwave','/payments',{method:'POST',body:{tx_ref:o.id,amount:(o.amount/100).toFixed(2),currency:'USD',redirect_url:config.origin+'/#billing-return',customer:{email},meta:{solace_order:o.id,solace_account:o.account},customizations:{title:'Solace '+o.plan}},idempotency:'solace-checkout-'+o.id});if(s.status!=='success')throw new DomainError(503,'Checkout preparation failed');return{reference:o.id,url:safeCheckoutUrl('flutterwave',s.data.link,config.mode)};
  },
  async checkout(o){
   if(o.provider!=='stripe')throw new DomainError(409,'Use the prepared provider checkout link');const s=await request('stripe','/checkout/sessions/'+ref(o.provider_checkout,'cs_'));stripeBinding(s,o);return s.status==='open'?safeCheckoutUrl('stripe',s.url):null;
  },
  async verify(o,paymentRef=''){
   if(o.provider==='stripe'){
    if(o.billing_mode==='recurring'){
     let subId=o.subscription_ref,invoice=paymentRef;
     if(!subId){const s=await request('stripe','/checkout/sessions/'+ref(o.provider_checkout,'cs_'));stripeBinding(s,o);if(!s.subscription)return{paid:false};subId=typeof s.subscription==='string'?s.subscription:s.subscription.id;invoice=invoice||(typeof s.invoice==='string'?s.invoice:s.invoice?.id);}
     const sub=await subscription(o,subId);invoice=invoice||(typeof sub.latest_invoice==='string'?sub.latest_invoice:sub.latest_invoice?.id);if(!invoice)return{paid:false,subscription:sub};return stripeInvoice(o,invoice,sub);
    }
    const s=await request('stripe','/checkout/sessions/'+ref(o.provider_checkout,'cs_'));stripeBinding(s,o);if(s.payment_status!=='paid'||s.status!=='complete')return{paid:false,expired:s.status==='expired'};
    validatePaid(o,{amount:s.amount_total,currency:s.currency?.toUpperCase(),mode:s.livemode?'live':'test',reference:s.client_reference_id});const pi=await request('stripe','/payment_intents/'+ref(typeof s.payment_intent==='string'?s.payment_intent:s.payment_intent?.id,'pi_')+'?expand[]=latest_charge');stripeMode(pi,o);
    if(pi.status!=='succeeded'||pi.amount_received!==o.amount||pi.currency!=='usd'||pi.metadata?.solace_order!==o.id||!ownerMatches(o,pi.metadata?.solace_account))throw new DomainError(409,'Confirmed charge does not match the order');
    return{paid:true,payment:pi.id,amount:o.amount,currency:'USD',mode:o.mode,reference:o.id,paidAt:pi.latest_charge?.created*1000||s.created*1000,review:pi.latest_charge?.disputed===true||pi.latest_charge?.amount_refunded>0,refunded:pi.latest_charge?.refunded===true};
   }
   if(o.provider==='paystack'){
    const r=await request('paystack','/transaction/verify/'+ref(o.id,'')),d=r.data;if(r.status!==true||!d)throw new DomainError(503,'Payment verification unavailable');if(d.status!=='success')return{paid:false};
    validatePaid(o,{amount:d.amount,currency:d.currency,mode:d.domain,reference:d.reference});if(metadata(d.metadata).solace_order!==o.id||!ownerMatches(o,metadata(d.metadata).solace_account))throw new DomainError(409,'Payment owner mismatch');return{paid:true,payment:String(d.id),amount:o.amount,currency:'USD',mode:o.mode,reference:o.id,paidAt:Date.parse(d.paid_at)};
   }
   const transaction=paymentRef||o.provider_payment;const path=/^\d{1,18}$/.test(transaction)?'/transactions/'+transaction+'/verify':'/transactions/verify_by_reference?tx_ref='+encodeURIComponent(o.id);const r=await request('flutterwave',path),d=r.data;if(r.status!=='success'||!d)throw new DomainError(503,'Payment verification unavailable');if(d.status!=='successful')return{paid:false};
   validatePaid(o,{amount:usdMinor(d.amount),currency:d.currency,mode:config.mode,reference:d.tx_ref});if(metadata(d.meta).solace_order!==o.id||!ownerMatches(o,metadata(d.meta).solace_account))throw new DomainError(409,'Payment owner mismatch');return{paid:true,payment:String(d.id),amount:o.amount,currency:'USD',mode:o.mode,reference:o.id,paidAt:Date.parse(d.created_at)};
  },
  async subscription(o,id=o.subscription_ref){return subscription(o,id);},
  async cancel(o,id,immediate=false){const s=await request('stripe','/subscriptions/'+ref(id,'sub_'),{method:immediate?'DELETE':'POST',body:new URLSearchParams(immediate?{invoice_now:'false',prorate:'false'}:{cancel_at_period_end:'true'}),idempotency:'solace-cancel-'+id+(immediate?'-now':'-end')});stripeMode(s,o);if(s.metadata?.solace_order!==o.id||!ownerMatches(o,s.metadata?.solace_account)||!(s.status==='canceled'||s.cancel_at_period_end===true))throw new DomainError(409,'Subscription cancellation not confirmed');return s;},
  async expire(o){const s=await request('stripe','/checkout/sessions/'+ref(o.provider_checkout,'cs_'));stripeBinding(s,o);if(s.status==='open'){const expired=await request('stripe','/checkout/sessions/'+ref(o.provider_checkout,'cs_')+'/expire',{method:'POST',body:new URLSearchParams(),idempotency:'solace-expire-'+o.id});stripeBinding(expired,o);if(expired.status!=='expired')throw new DomainError(409,'Checkout expiry not confirmed');return expired;}return s;},
  async chargeContext(charge){const c=await request('stripe','/charges/'+ref(charge,'ch_'));stripeMode(c,{mode:config.mode});let meta=c.metadata||{};const payment=typeof c.payment_intent==='string'?c.payment_intent:c.payment_intent?.id||'',customer=typeof c.customer==='string'?c.customer:c.customer?.id||'';if(!customer&&payment&&!meta.solace_order){const p=await request('stripe','/payment_intents/'+ref(payment,'pi_'));stripeMode(p,{mode:config.mode});meta=p.metadata||{};}return{payment,customer,order:meta.solace_order||'',ownerHash:typeof meta.solace_account==='string'?createHash('sha256').update('billing-owner:'+meta.solace_account).digest('hex'):''};},
  async risk(o,charge){const c=await request('stripe','/charges/'+ref(charge,'ch_'));stripeMode(c,o);if(typeof c.payment_intent!=='string')throw new DomainError(409,'Charge payment unavailable');return{payment:c.payment_intent,review:c.disputed===true,refunded:c.refunded===true};}
 };
}
export function billingWebhook(provider,raw,headers,config,clock=Date.now()){
 const c=config.providers[provider];if(!c?.ready)throw new DomainError(503,'Payment webhook is not configured');
 if(provider==='flutterwave'){if(!equal(headers['verif-hash'],c.webhook))throw new DomainError(401,'Invalid webhook signature');}
 else{
  const h=headers[provider==='stripe'?'stripe-signature':'paystack-signature'];if(typeof h!=='string'||h.length>4096)throw new DomainError(401,'Invalid webhook signature');const fields=h.split(',').map(s=>s.trim().split('=')),times=fields.filter(([k])=>k==='t');if(times.length!==1||!/^\d{10}$/.test(times[0][1])||Math.abs(Math.floor(clock/1000)-Number(times[0][1]))>300)throw new DomainError(401,'Invalid webhook signature');
  const algorithm=provider==='stripe'?'sha256':'sha512',expected=createHmac(algorithm,c.webhook).update(times[0][1]+'.').update(raw).digest('hex');if(!fields.some(([k,v])=>k==='v1'&&equal(provider==='paystack'?v?.split(':')[1]:v,expected)))throw new DomainError(401,'Invalid webhook signature');
 }
 let event;try{event=JSON.parse(raw.toString('utf8'));}catch{throw new DomainError(400,'Invalid webhook body');}if(!event||typeof event!=='object'||Array.isArray(event))throw new DomainError(400,'Invalid webhook body');
 if(provider==='stripe'&&(event.livemode!==(config.mode==='live')||!/^evt_[A-Za-z0-9]{3,128}$/.test(event.id||'')))throw new DomainError(400,'Webhook mode or event mismatch');
 const type=provider==='stripe'?event.type:event.event;if(typeof type!=='string'||type.length>120)throw new DomainError(400,'Invalid webhook event');
 const d=provider==='stripe'?event.data?.object:event.data;if(!d||typeof d!=='object')throw new DomainError(400,'Invalid webhook event data');
 const key=provider==='stripe'?event.id:createHash('sha256').update(JSON.stringify([type,d.id,d.status,d.reference||d.tx_ref])).digest('hex');return{type,data:d,key,hash:createHash('sha256').update(raw).digest('hex')};
}

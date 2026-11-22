import http from 'node:http';
import {randomBytes,createHmac} from 'node:crypto';
import {addPaidPeriod} from '../services/billing-domain.mjs';
export async function billingFixture({port,mode='test'}){
 const sessions=new Map(),transactions=new Map(),subscriptions=new Map(),invoices=new Map(),prices=new Map(),idempotency=new Map();let next=300000,unavailable=false;
 const keys={STRIPE_BILLING_SECRET_KEY:'sk_'+mode+'_'+'STRIPEFIXTURE'.repeat(3),STRIPE_BILLING_WEBHOOK_SECRET:'whsec_'+'STRIPEFIXTURE'.repeat(3),PAYSTACK_BILLING_SECRET_KEY:'sk_'+mode+'_'+'PAYSTACKFIXTURE'.repeat(3),PAYSTACK_BILLING_WEBHOOK_SECRET:'whsec_'+'PAYSTACKFIXTURE'.repeat(3),FLUTTERWAVE_BILLING_SECRET_KEY:(mode==='test'?'FLWSECK_TEST-':'FLWSECK-')+'FLWFIXTURE'.repeat(4),FLUTTERWAVE_BILLING_WEBHOOK_HASH:'FICTIONAL-FLUTTERWAVE-HASH-'.repeat(3)};
 const id=prefix=>prefix+randomBytes(10).toString('hex');
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');if(unavailable){res.writeHead(503).end('{"error":"FICTIONAL PRIVATE PROVIDER FAILURE"}');return;}let raw='';for await(const c of req)raw+=c;
  const u=new URL(req.url,'http://fixture'),parts=u.pathname.split('/').filter(Boolean),provider=parts.shift(),path='/'+parts.join('/'),method=req.method;
  const respond=(value,status=200)=>{res.writeHead(status).end(JSON.stringify(value));};
  if(provider==='stripe'){
   if(path==='/v1/checkout/sessions'&&method==='POST'){
    const retry=req.headers['idempotency-key'];if(idempotency.has(retry)){respond(sessions.get(idempotency.get(retry)));return;}const b=new URLSearchParams(raw),s={id:id('cs_'),object:'checkout.session',livemode:mode==='live',mode:b.get('mode'),client_reference_id:b.get('client_reference_id'),metadata:{solace_order:b.get('metadata[solace_order]'),solace_account:b.get('metadata[solace_account]')},amount_total:Number(b.get('line_items[0][price_data][unit_amount]')),currency:'usd',status:'open',payment_status:'unpaid',created:Math.floor(Date.now()/1000),payment_intent:null,subscription:null,invoice:null,url:'https://checkout.stripe.com/pay/FICTIONAL',interval:b.get('line_items[0][price_data][recurring][interval]')};sessions.set(s.id,s);idempotency.set(retry,s.id);respond(s);return;
   }
   const checkout=path.match(/^\/v1\/checkout\/sessions\/(cs_[a-z0-9]+)(\/expire)?$/);if(checkout){const s=sessions.get(checkout[1]);if(!s){respond({},404);return;}if(checkout[2])s.status='expired';respond(s);return;}
   const pi=path.match(/^\/v1\/payment_intents\/(pi_[a-z0-9]+)$/);if(pi){respond(transactions.get(pi[1])||{},transactions.has(pi[1])?200:404);return;}
   const sub=path.match(/^\/v1\/subscriptions\/(sub_[a-z0-9]+)$/);if(sub){const s=subscriptions.get(sub[1]);if(!s){respond({},404);return;}if(method==='DELETE'){s.status='canceled';s.cancel_at_period_end=false;}if(method==='POST')s.cancel_at_period_end=true;respond(s);return;}
   const charge=path.match(/^\/v1\/charges\/(ch_[a-z0-9]+)$/);if(charge){respond(transactions.get(charge[1])||{},transactions.has(charge[1])?200:404);return;}
   const invoice=path.match(/^\/v1\/invoices\/(in_[a-z0-9]+)$/);if(invoice){respond(invoices.get(invoice[1])||{},invoices.has(invoice[1])?200:404);return;}
   const price=path.match(/^\/v1\/prices\/(price_[a-z0-9]+)$/);if(price){respond(prices.get(price[1])||{},prices.has(price[1])?200:404);return;}
  }
  if(provider==='paystack'){
   if(path==='/transaction/initialize'&&method==='POST'){const b=JSON.parse(raw);let t=transactions.get('paystack:'+b.reference);if(!t){t={id:next++,reference:b.reference,amount:b.amount,currency:b.currency,metadata:JSON.parse(b.metadata),domain:mode,status:'pending',paid_at:null};transactions.set('paystack:'+b.reference,t);}respond({status:true,data:{reference:b.reference,authorization_url:'https://checkout.paystack.com/FICTIONAL'+b.reference}});return;}
   const verify=path.match(/^\/transaction\/verify\/(.+)$/);if(verify){respond({status:true,data:transactions.get('paystack:'+verify[1])});return;}
  }
  if(provider==='flutterwave'){
   if(path==='/v3/payments'&&method==='POST'){const b=JSON.parse(raw);let t=transactions.get('flutterwave:'+b.tx_ref);if(!t){t={id:next++,tx_ref:b.tx_ref,amount:b.amount,currency:b.currency,meta:b.meta,status:'pending',created_at:new Date().toISOString()};transactions.set('flutterwave:'+b.tx_ref,t);transactions.set('flutterwave-id:'+t.id,t);}respond({status:'success',data:{link:'https://checkout.flutterwave.com/FICTIONAL'+b.tx_ref}});return;}
   if(path==='/v3/transactions/verify_by_reference'){respond({status:'success',data:transactions.get('flutterwave:'+u.searchParams.get('tx_ref'))});return;}
   const verify=path.match(/^\/v3\/transactions\/(\d+)\/verify$/);if(verify){respond({status:'success',data:transactions.get('flutterwave-id:'+verify[1])});return;}
  }
  respond({},404);
 });await new Promise(r=>server.listen(port,'127.0.0.1',r));
 function invoiceFor(s,sub,{start=Math.floor(Date.now()/1000)-2,end,paid=true}={}){
  const price=id('price_');prices.set(price,{id:price,currency:'usd',unit_amount:s.amount_total,recurring:{interval:s.interval,interval_count:1}});const inv={id:id('in_'),livemode:mode==='live',parent:{subscription_details:{subscription:sub.id,metadata:sub.metadata}},customer:sub.customer,currency:'usd',amount_due:s.amount_total,amount_paid:paid?s.amount_total:0,status:paid?'paid':'open',status_transitions:{paid_at:Math.floor(Date.now()/1000)},lines:{has_more:false,data:[{amount:s.amount_total,quantity:1,pricing:{price_details:{price}},period:{start,end:end||Math.floor(addPaidPeriod(start*1000,s.interval==='year'?'annual':'monthly')/1000)}}]}};invoices.set(inv.id,inv);sub.latest_invoice=inv.id;return inv;
 }
 function paid(provider,orderId,options={}){
  if(provider==='stripe'){
   const s=[...sessions.values()].find(s=>s.client_reference_id===orderId);if(!s)throw Error('Fixture checkout missing');s.status='complete';s.payment_status='paid';
   if(s.mode==='subscription'){const sub={id:id('sub_'),livemode:mode==='live',metadata:s.metadata,customer:id('cus_'),status:'active',cancel_at_period_end:false,latest_invoice:null};subscriptions.set(sub.id,sub);s.subscription=sub.id;s.customer=sub.customer;s.invoice=invoiceFor(s,sub,options).id;return s;}
   const p={id:id('pi_'),livemode:mode==='live',status:'succeeded',amount_received:s.amount_total,currency:'usd',metadata:s.metadata,latest_charge:{id:id('ch_'),created:Math.floor(Date.now()/1000),refunded:false,disputed:false}};transactions.set(p.id,p);s.payment_intent=p.id;return s;
  }
  const t=transactions.get(provider+':'+orderId);if(!t)throw Error('Fixture transaction missing');t.status=provider==='paystack'?'success':'successful';if(provider==='paystack')t.paid_at=new Date().toISOString();return t;
 }
 async function event(base,provider,type,data,{eventId=id('evt_'),bodyOverride}={}){
  const raw=Buffer.from(bodyOverride||JSON.stringify(provider==='stripe'?{id:eventId,type,livemode:mode==='live',data:{object:data}}:{event:type,data},null,2)),time=Math.floor(Date.now()/1000),headers={'Content-Type':'application/json'};
  if(provider==='stripe')headers['Stripe-Signature']='t='+time+',v1='+createHmac('sha256',keys.STRIPE_BILLING_WEBHOOK_SECRET).update(time+'.').update(raw).digest('hex');
  if(provider==='paystack')headers['Paystack-Signature']='t='+time+',v1=whk_fixture:'+createHmac('sha512',keys.PAYSTACK_BILLING_WEBHOOK_SECRET).update(time+'.').update(raw).digest('hex');
  if(provider==='flutterwave')headers['verif-hash']=keys.FLUTTERWAVE_BILLING_WEBHOOK_HASH;
  const r=await fetch(base+'/api/membership/billing/webhooks/'+provider,{method:'POST',headers,body:raw});return{status:r.status,data:await r.json(),eventId,raw,headers};
 }
 return{server,keys,sessions,transactions,subscriptions,invoices,prices,paid,event,invoiceFor,down:v=>{unavailable=v;}};
}

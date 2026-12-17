import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import {billingConfig,usdMinor,addPaidPeriod,safeCheckoutUrl,paidInvoicePeriod,validatePaid} from '../services/billing-domain.mjs';
import {billingWebhook,billingAdapters} from '../services/billing-providers.mjs';
const env={BILLING_MODE:'live',BILLING_LIVE_ENABLED:'true',BILLING_PRICES_APPROVED:'true',BILLING_USD_ENABLED:'true',BILLING_PUBLIC_URL:'https://solace.example',BILLING_COUNTRIES:'NG,GB,US',BILLING_ENCRYPTION_KEY:'ab'.repeat(32),BILLING_STRIPE_RECURRING_ENABLED:'true',STRIPE_BILLING_SECRET_KEY:'sk_live_'+'A'.repeat(24),STRIPE_BILLING_WEBHOOK_SECRET:'whsec_'+'B'.repeat(24),PAYSTACK_BILLING_SECRET_KEY:'sk_live_'+'C'.repeat(24),PAYSTACK_BILLING_WEBHOOK_SECRET:'whsec_'+'D'.repeat(24),FLUTTERWAVE_BILLING_SECRET_KEY:'FLWSECK-'+'E'.repeat(24),FLUTTERWAVE_BILLING_WEBHOOK_HASH:'F'.repeat(40)},config=billingConfig(env);
test('billing activation requires reviewed live prices, USD, country scope and matching private credentials',()=>{
 assert.equal(billingConfig({}).providers.stripe.ready,false);assert.ok(Object.values(config.providers).every(p=>p.ready));assert.equal(config.providers.stripe.recurring,true);assert.equal(config.providers.paystack.recurring,false);
 for(const change of [{BILLING_LIVE_ENABLED:'false'},{BILLING_PRICES_APPROVED:'false'},{BILLING_USD_ENABLED:'false'},{BILLING_PUBLIC_URL:'http://solace.example'},{BILLING_ENCRYPTION_KEY:''},{BILLING_COUNTRIES:''}])assert.ok(Object.values(billingConfig({...env,...change}).providers).every(p=>!p.ready));assert.equal(billingConfig({...env,STRIPE_BILLING_SECRET_KEY:'sk_test_'+'A'.repeat(24)}).providers.stripe.ready,false);
 for(const [provider,host]of [['stripe','checkout.stripe.com'],['paystack','checkout.paystack.com'],['flutterwave','checkout.flutterwave.com']]){assert.equal(safeCheckoutUrl(provider,'https://'+host+'/secure'),'https://'+host+'/secure');for(const bad of ['http://'+host+'/pay','https://'+host+'.evil.test/pay','https://'+host+'@evil.test/pay','https://'+host+':8443/pay'])assert.throws(()=>safeCheckoutUrl(provider,bad));}
});
test('billing money and calendar periods use precise cents and valid billing intervals',()=>{
 assert.equal(usdMinor('9.99'),999);assert.equal(usdMinor(89.91),8991);for(const v of ['1e3','9.999','-1','NaN',0])assert.throws(()=>usdMinor(v));
 assert.equal(new Date(addPaidPeriod(Date.UTC(2026,0,31),'monthly')).toISOString(),'2026-02-28T00:00:00.000Z');assert.equal(new Date(addPaidPeriod(Date.UTC(2024,1,29),'annual')).toISOString(),'2025-02-28T00:00:00.000Z');
 const o={amount:999,mode:'live',id:'order'};assert.doesNotThrow(()=>validatePaid(o,{amount:999,currency:'USD',mode:'live',reference:'order'}));for(const v of [{amount:1},{currency:'NGN'},{mode:'test'},{reference:'another'}])assert.throws(()=>validatePaid(o,{amount:999,currency:'USD',mode:'live',reference:'order',...v}));assert.throws(()=>paidInvoicePeriod(1000,1001,'monthly'));
});
test('provider webhooks authenticate raw bytes, timestamps, mode and provider-specific signatures',()=>{
 const now=Math.floor(Date.now()/1000),raw=Buffer.from('{ "id":"evt_FICTIONAL123", "type":"checkout.session.completed", "livemode":true, "data":{"object":{"id":"cs_FICTIONAL123"}} }');
 const sig=(algorithm,key,time=now)=>'t='+time+',v1='+(algorithm==='sha512'?'whk_fixture:':'')+createHmac(algorithm,key).update(time+'.').update(raw).digest('hex');
 assert.equal(billingWebhook('stripe',raw,{'stripe-signature':sig('sha256',config.providers.stripe.webhook)},config).type,'checkout.session.completed');
 assert.throws(()=>billingWebhook('stripe',raw,{'stripe-signature':sig('sha256',config.providers.stripe.webhook,now-301)},config));assert.throws(()=>billingWebhook('stripe',raw,{'stripe-signature':sig('sha256',config.providers.stripe.webhook,now+301)},config));assert.throws(()=>billingWebhook('stripe',Buffer.from(JSON.stringify(JSON.parse(raw))),{'stripe-signature':sig('sha256',config.providers.stripe.webhook)},config));
 const body=Buffer.from('{ "event":"charge.success", "data":{"id":123,"reference":"order","status":"success"}}'),ps='t='+now+',v1=whk_fixture:'+createHmac('sha512',config.providers.paystack.webhook).update(now+'.').update(body).digest('hex');assert.equal(billingWebhook('paystack',body,{'paystack-signature':ps},config).type,'charge.success');assert.throws(()=>billingWebhook('paystack',body,{'x-paystack-signature':'legacy'},config));assert.equal(billingWebhook('flutterwave',body,{'verif-hash':config.providers.flutterwave.webhook},config).type,'charge.success');assert.throws(()=>billingWebhook('flutterwave',body,{'verif-hash':'wrong'},config));
});
test('billing adapters pin provider endpoints and preserve server-owned amounts, references and safe redirects',async()=>{
 const calls=[],order={id:'11111111-1111-1111-1111-111111111111',account:'owner',owner_hash:createHash('sha256').update('billing-owner:owner').digest('hex'),amount:999,mode:'live',provider:'stripe',plan:'plus',cycle:'monthly',billing_mode:'prepaid'};
 const adapters=billingAdapters(config,{fetcher:async(url,options)=>{calls.push({url,options});if(url.includes('stripe.com'))return new Response(JSON.stringify({id:'cs_fixture123',livemode:true,mode:'payment',client_reference_id:order.id,metadata:{solace_order:order.id,solace_account:'owner'},url:'https://checkout.stripe.com/pay/fixture'}));if(url.includes('paystack'))return new Response(JSON.stringify({status:true,data:{reference:order.id,authorization_url:'https://checkout.paystack.com/fixture'}}));return new Response(JSON.stringify({status:'success',data:{link:'https://checkout.flutterwave.com/fixture'}}));}});
 for(const provider of ['stripe','paystack','flutterwave'])await adapters.create({...order,provider},'fictional@example.test');assert.equal(calls[0].options.body.get('line_items[0][price_data][unit_amount]'),'999');assert.equal(JSON.parse(calls[1].options.body).amount,999);assert.equal(JSON.parse(calls[2].options.body).amount,'9.99');assert.ok(calls.every(c=>c.options.redirect==='error'));assert.equal(calls[0].options.headers['Idempotency-Key'],'solace-checkout-'+order.id);
 assert.equal(calls[0].options.body.get('managed_payments[enabled]'),'false');
});

test('Flutterwave sandbox checkout links require test mode', () => {
 const url = 'https://checkout-v2.dev-flutterwave.com/pay/example';
 assert.equal(safeCheckoutUrl('flutterwave', url, 'test'), url);
 assert.throws(() => safeCheckoutUrl('flutterwave', url, 'live'));
 assert.throws(() => safeCheckoutUrl('flutterwave', url));
});

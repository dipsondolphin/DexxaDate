require('reflect-metadata');
const {Module,UnauthorizedException}=require('@nestjs/common');
const {NestFactory}=require('@nestjs/core');
const {createHmac}=require('node:crypto');
const {BillingEventsController}=require('../dist/billing-events.controller');
const {BillingEventsService}=require('../dist/billing-events.service');
const {PaystackAdapter}=require('../dist/paystack');
const config={environment:'SANDBOX',apiOrigin:'https://api.paystack.co',checkoutOrigin:'https://checkout.paystack.com',callbackUrl:'https://example.test/return',secretKey:'sk_test_'+ 'a'.repeat(24)};
const webhookSecret='whsec_fictionalHttpSigningSecret',raw=' { "event" : "charge.success", "data" : { "domain":"test", "reference":"qa-http" } }\n';
let app,url,adapter,received;
beforeAll(async()=>{
 class Harness{}
 Module({controllers:[BillingEventsController],providers:[{provide:BillingEventsService,useValue:{accept:async(bytes,signature)=>{try{received=adapter.handleWebhook(bytes,signature);}catch{throw new UnauthorizedException();}}}}]})(Harness);
 app=await NestFactory.create(Harness,{rawBody:true,logger:false});await app.listen(0,'127.0.0.1');url=await app.getUrl();
});
afterAll(async()=>{await app?.close();});
const deliver=(headers,body=raw)=>fetch(url+'/billing/webhooks/paystack',{method:'POST',headers:{'Content-Type':'application/json',...headers},body});
test('actual Nest HTTP endpoint accepts the current header with unchanged raw bytes',async()=>{
 adapter=new PaystackAdapter({...config,webhookSecret});const now=Math.floor(Date.now()/1000);
 const signature='t='+now+',v1=whk_fixture:'+createHmac('sha512',webhookSecret).update(now+'.').update(raw).digest('hex');
 expect((await deliver({'paystack-signature':signature})).status).toBe(200);expect(received.eventType).toBe('charge.success');
 expect((await deliver({'paystack-signature':signature},raw+' ')).status).toBe(401);
});
test('legacy-only accounts work but an invalid present modern header is never ignored',async()=>{
 adapter=new PaystackAdapter(config);const signature=createHmac('sha512',config.secretKey).update(raw).digest('hex');
 expect((await deliver({'x-paystack-signature':signature})).status).toBe(200);
 expect((await deliver({'paystack-signature':'invalid','x-paystack-signature':signature})).status).toBe(401);
 expect((await deliver({})).status).toBe(400);
});

const {randomBytes}=require('node:crypto');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable test database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.BILLING_PHASE3_ENABLED='true';
process.env.REVENUECAT_ENABLED='true';
process.env.BILLING_ENVIRONMENT='SANDBOX';
process.env.BILLING_ENCRYPTION_KEY=randomBytes(32).toString('hex');
process.env.TOKEN_SECRET=randomBytes(48).toString('hex');
process.env.PRICING_SESSION_URL='http://127.0.0.1:1/internal/session';
process.env.PAYSTACK_SECRET_KEY='sk_test_'+randomBytes(24).toString('hex');
process.env.PAYSTACK_API_ORIGIN='https://api.paystack.co';
process.env.PAYSTACK_CHECKOUT_ORIGIN='https://checkout.paystack.com';
process.env.PAYSTACK_CALLBACK_URL='https://example.test/return';
process.env.BILLING_REMINDERS_ENABLED='false';
const {createApp}=require('../dist/main');
test('enabled Nest module starts every payment and reminder controller and enforces authentication',async()=>{
 const app=await createApp();
 try{
  await app.listen(0,'127.0.0.1');const address=await app.getUrl();
  for(const path of ['/billing/mobile/entitlements','/billing/mobile/credits','/billing/reminders','/billing/orders/00000000-0000-4000-8000-000000000000']){
   const response=await fetch(address+path);expect(response.status).toBe(401);
  }
  const callback=await fetch(address+'/billing/webhooks/paystack',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  expect(callback.status).toBe(400);
 }finally{await app.close();}
},15000);

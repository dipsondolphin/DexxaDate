const {ProviderRouter}=require('../dist/provider-router');
const {ProviderError}=require('../dist/payment-provider');
const {randomBytes}=require('node:crypto');
test('Redis circuit blocks after three transient failures and respects database routing',async()=>{
 if(!process.env.BILLING_REDIS_URL)throw Error('Dedicated Redis test URL required');
 process.env.BILLING_ENVIRONMENT='SANDBOX';process.env.PAYSTACK_SECRET_KEY='sk_test_'+randomBytes(24).toString('hex');
 process.env.PAYSTACK_API_ORIGIN='https://api.paystack.co';process.env.PAYSTACK_CHECKOUT_ORIGIN='https://checkout.paystack.com';
 process.env.PAYSTACK_CALLBACK_URL='https://example.test/return';
 const findMany=jest.fn(async()=>[{source:'WEB_PAYSTACK'}]);
 const Redis=require('ioredis'); const control=new Redis(process.env.BILLING_REDIS_URL);
 await control.del('solace:billing:SANDBOX:WEB_PAYSTACK:circuit','solace:billing:SANDBOX:WEB_PAYSTACK:circuit:failures');
 const router=new ProviderRouter({paymentRoute:{findMany}});
 try{
  await new Promise(r=>setTimeout(r,120));
  const provider=router.get('WEB_PAYSTACK');
  for(let i=0;i<3;i++)await expect(router.run(provider,()=>Promise.reject(new ProviderError('outage',false,true)))).rejects.toThrow('outage');
  await expect(router.candidates('NG','NGN','card')).rejects.toMatchObject({status:503});
  expect(findMany.mock.calls[0][0].where).toEqual({country:'NG',currency:'NGN',method:'card',enabled:true});
 }finally{await router.onModuleDestroy();await control.del('solace:billing:SANDBOX:WEB_PAYSTACK:circuit','solace:billing:SANDBOX:WEB_PAYSTACK:circuit:failures');await control.quit();}
});

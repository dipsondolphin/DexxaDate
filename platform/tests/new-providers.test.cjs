const {randomUUID,createHmac}=require('node:crypto');
const Stripe=require('stripe');
const {StripeAdapter}=require('../dist/stripe');
const {PaddleAdapter}=require('../dist/paddle');
const {DojahIdentity,SumsubIdentity,SmileIdentity}=require('../dist/identity-adapters');
process.env.BILLING_ENVIRONMENT='SANDBOX';
const original=global.fetch;
afterEach(()=>{global.fetch=original;});
const paddleId=prefix=>prefix+'_'+('a'.repeat(26));
function paddle(){process.env.PADDLE_API_ORIGIN='https://sandbox-api.paddle.com';process.env.PADDLE_SECRET_KEY='qa-secret';process.env.PADDLE_WEBHOOK_SECRET='qa-webhook-secret-with-32-characters';process.env.PADDLE_CHECKOUT_ORIGIN='https://checkout.example.test';return new PaddleAdapter();}
test('Paddle signatures bind exact bytes and expire after five seconds',()=>{
 const provider=paddle(),raw=Buffer.from(JSON.stringify({event_id:'evt_qa',event_type:'transaction.completed',data:{id:paddleId('txn')}})),ts=String(Math.floor(Date.now()/1000));
 const h=createHmac('sha256',process.env.PADDLE_WEBHOOK_SECRET).update(ts+':').update(raw).digest('hex');
 expect(provider.handleWebhook(raw,'ts='+ts+';h1='+h).data.reference).toBe(paddleId('txn'));
 expect(()=>provider.handleWebhook(Buffer.from(raw.toString()+' '),'ts='+ts+';h1='+h)).toThrow();
 expect(()=>provider.handleWebhook(raw,'ts=1;h1='+h)).toThrow();
});
test('Paddle refund reconciliation uses the documented filtered list endpoint',async()=>{
 const provider=paddle(),calls=[];
 global.fetch=async(url)=>{calls.push(url);return Response.json({data:[{id:paddleId('adj'),action:'refund',status:'approved',transaction_id:paddleId('txn'),currency_code:'USD',totals:{total:'100'}}]});};
 expect(await provider.fetchRefund(paddleId('adj'))).toMatchObject({status:'processed',amountMinor:100n});
 expect(calls).toEqual(['https://sandbox-api.paddle.com/adjustments?id='+paddleId('adj')]);
});
test('Paddle checkout refuses unexpected destinations',async()=>{
 const provider=paddle();global.fetch=async()=>Response.json({data:{id:paddleId('txn'),checkout:{url:'https://attacker.example.test'}}});
 await expect(provider.createCheckout({reference:randomUUID(),email:'qa@example.test',currency:'USD',amountMinor:100n,method:'card',planCode:paddleId('pri')})).rejects.toMatchObject({ambiguous:true});
});
test('Stripe SDK validates webhook signature and sandbox environment',()=>{
 process.env.STRIPE_WEBHOOK_SECRET='whsec_'+randomUUID();const sdk=new Stripe('sk_test_qa'),adapter=new StripeAdapter(sdk);
 const raw=JSON.stringify({id:'evt_qa',type:'checkout.session.completed',livemode:false,data:{object:{id:'cs_test_qa'}}});
 const signature=sdk.webhooks.generateTestHeaderString({payload:raw,secret:process.env.STRIPE_WEBHOOK_SECRET});
 expect(adapter.handleWebhook(Buffer.from(raw),signature).data.reference).toBe('cs_test_qa');
 expect(()=>adapter.handleWebhook(Buffer.from(raw+' '),signature)).toThrow();
 const live=raw.replace('"livemode":false','"livemode":true'),signed=sdk.webhooks.generateTestHeaderString({payload:live,secret:process.env.STRIPE_WEBHOOK_SECRET});
 expect(()=>adapter.handleWebhook(Buffer.from(live),signed)).toThrow('environment');
});
test('Stripe uses hosted checkout, stable idempotency and exact catalogue amounts',async()=>{
 process.env.STRIPE_RETURN_URL='https://member.example.test/';const create=jest.fn(async()=>({id:'cs_test_qa',url:'https://checkout.stripe.com/c/pay/qa',livemode:false}));
 const adapter=new StripeAdapter({prices:{retrieve:async()=>({id:'price_qa',livemode:false,unit_amount:1200,currency:'usd',recurring:{interval:'month',interval_count:1},billing_scheme:'per_unit',active:true})},checkout:{sessions:{create}}});
 const key=randomUUID();expect(await adapter.createCheckout({reference:key,amountMinor:1200n,currency:'USD',method:'card',email:'qa@example.test',planCode:'price_qa'})).toMatchObject({reference:key,providerReference:'cs_test_qa'});
 expect(create.mock.calls[0][1]).toEqual({idempotencyKey:key});
 expect(create.mock.calls[0][0].managed_payments).toEqual({enabled:false});
 await expect(adapter.verifyPlan({planCode:'price_qa',amountMinor:1201n,currency:'USD',intervalMonths:1})).rejects.toThrow('catalogue');
 await expect(adapter.chargeAuthorization()).rejects.toThrow('merchant retries');
});
test('Dojah sends no Bearer prefix and checks the registry face match and verified DOB',async()=>{
 process.env.DOJAH_API_ORIGIN='https://api.dojah.io';process.env.DOJAH_APP_ID='qa-app';process.env.DOJAH_SECRET_KEY='qa-secret';process.env.DOJAH_DOB_FORMAT='DD-MM-YYYY';
 let request;global.fetch=async(url,init)=>{request={url,init};return Response.json({entity:{birthdate:'10-06-1990',selfie_verification:{confidence_value:99.81,match:true}}});};
 const adapter=new DojahIdentity(),check=randomUUID();
 const response=await adapter.start({checkId:check,memberId:randomUUID(),country:'NG',documentType:'NIN',documentNumber:'00000000000',selfie:Buffer.from('qa')});
 expect(response.result).toMatchObject({state:'PASSED',adult:true});expect(request.init.headers.Authorization).toBe('qa-secret');
 expect(request.url).toBe('https://api.dojah.io/api/v1/kyc/nin/verify');
 delete process.env.DOJAH_BVN_ENABLED;
 await expect(adapter.start({country:'NG',documentType:'BVN',documentNumber:'00000000000',selfie:Buffer.from('qa')})).rejects.toThrow();
});
test('Sumsub requests sign timestamp, method, path and exact body',async()=>{
 process.env.SUMSUB_API_ORIGIN='https://api.sumsub.com';process.env.SUMSUB_APP_TOKEN='qa-app';process.env.SUMSUB_SECRET_KEY='qa-secret';process.env.SUMSUB_LEVEL_NAME='ID + selfie + adult';
 const calls=[],checkId=randomUUID();global.fetch=async(url,init)=>{calls.push({url,init});return Response.json(url.includes('accessTokens')?{token:'qa-token',userId:checkId}:{id:'applicant-qa'});};
 const session=await new SumsubIdentity().start({checkId,memberId:randomUUID(),country:'NG',documentType:'PASSPORT'});
 expect(session).toEqual({reference:'applicant-qa',token:'qa-token'});
 for(const call of calls){const path=call.url.slice('https://api.sumsub.com'.length),ts=call.init.headers['X-App-Access-Ts'];
  expect(call.init.headers['X-App-Access-Sig']).toBe(createHmac('sha256','qa-secret').update(ts+call.init.method+path+call.init.body).digest('hex'));}
});
test('Sumsub webhook tampering and a completed but rejected applicant cannot grant verification',async()=>{
 process.env.SUMSUB_WEBHOOK_SECRET='a'.repeat(32);const adapter=new SumsubIdentity(),check=randomUUID();
 const raw=Buffer.from(JSON.stringify({applicantId:'qa',externalUserId:check})),sig=createHmac('sha256',process.env.SUMSUB_WEBHOOK_SECRET).update(raw).digest('hex');
 expect(adapter.webhook(raw,sig,'HMAC_SHA256_HEX')).toEqual({checkId:check,reference:'qa'});
 expect(()=>adapter.webhook(Buffer.from(raw.toString()+' '),sig,'HMAC_SHA256_HEX')).toThrow();
 global.fetch=async()=>Response.json({id:'qa',externalUserId:check,review:{levelName:process.env.SUMSUB_LEVEL_NAME,reviewStatus:'completed',reviewResult:{reviewAnswer:'RED'}},info:{dob:'1990-01-01',idDocs:[{idDocType:'PASSPORT',number:'qa'}]}});
 expect(await adapter.result({checkId:check},'qa')).toMatchObject({state:'NEEDS_REVIEW'});
});
test('Smile v3 mints a country/document-bound token and refuses environment mismatch',async()=>{
 process.env.TRUST_ENVIRONMENT='SANDBOX';process.env.SMILE_API_ORIGIN='https://testapi.smileidentity.com';process.env.SMILE_PARTNER_ID='12345';process.env.SMILE_API_KEY='qa-key';process.env.SMILE_CALLBACK_URL='https://example.test/webhook';
 let init;global.fetch=async(url,options)=>{expect(url).toBe('https://testapi.smileidentity.com/v3/token');init=options;return Response.json({token:'qa-token'});};
 const check=randomUUID();expect(await new SmileIdentity().start({checkId:check,memberId:randomUUID(),country:'NG',documentType:'NIN'})).toMatchObject({reference:check,token:'qa-token'});
 expect(init.body.get('user_id')).toBe(check);expect(JSON.parse(init.body.get('payload'))).toMatchObject({country:'NG',id_type:'NIN'});
 process.env.SMILE_API_ORIGIN='https://api.smileidentity.com';expect(()=>new SmileIdentity()).toThrow('environment');
});

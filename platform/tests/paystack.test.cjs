const {PaystackAdapter}=require('../dist/paystack');
const {createHmac}=require('node:crypto');
const secret='sk_test_'+'a'.repeat(24);
const config={environment:'SANDBOX',apiOrigin:'https://api.paystack.co',checkoutOrigin:'https://checkout.paystack.com',callbackUrl:'https://example.test/return',secretKey:secret};
test('provider rejects a live key or unapproved endpoint in sandbox',()=>{
 expect(()=>new PaystackAdapter({...config,secretKey:'sk_live_'+'a'.repeat(24)})).toThrow();
 expect(()=>new PaystackAdapter({...config,apiOrigin:'https://api.example.test'})).toThrow();
});
test('exact raw-byte HMAC and mode binding are mandatory',()=>{
 const provider=new PaystackAdapter(config);
 const raw=Buffer.from(JSON.stringify({event:'charge.success',data:{reference:'abc',domain:'test'}}));
 const signature=createHmac('sha512',secret).update(raw).digest('hex');
 expect(provider.handleWebhook(raw,signature).eventType).toBe('charge.success');
 expect(()=>provider.handleWebhook(Buffer.concat([raw,Buffer.from(' ')]),signature)).toThrow();
 const live=Buffer.from(JSON.stringify({event:'charge.success',data:{domain:'live'}}));
 expect(()=>provider.handleWebhook(live,createHmac('sha512',secret).update(live).digest('hex'))).toThrow();
});
test('checkout binds provider reference and rejects credential-bearing redirects',async()=>{
 const body={reference:'abc-123',email:'test@example.test',amountMinor:10000n,currency:'NGN',method:'card'};
 const make=url=>new PaystackAdapter(config,async()=>Response.json({status:true,data:{reference:body.reference,authorization_url:url}}));
 expect((await make('https://checkout.paystack.com/abc').createCheckout(body)).reference).toBe('abc-123');
 await expect(make('https://evil.example/abc').createCheckout(body)).rejects.toMatchObject({ambiguous:true});
 await expect(make('https://user:pass@checkout.paystack.com/abc').createCheckout(body)).rejects.toThrow();
});

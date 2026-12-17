const {PaystackAdapter}=require('../dist/paystack');
const {createHmac}=require('node:crypto');
const secret='sk_test_'+'a'.repeat(24);
const config={environment:'SANDBOX',apiOrigin:'https://api.paystack.co',checkoutOrigin:'https://checkout.paystack.com',callbackUrl:'https://example.test/return',secretKey:secret};
const webhookSecret='whsec_'+ 'fictionalSigningSecret'.repeat(2);
const signed=(raw,time=Math.floor(Date.now()/1000),key=webhookSecret)=>'t='+time+',v1=whk_fixture:'+createHmac('sha512',key).update(String(time)+'.').update(raw).digest('hex');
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

test('modern timestamped Paystack signatures support key rotation and stable replay identity',()=>{
 const provider=new PaystackAdapter({...config,webhookSecret}),raw=Buffer.from('{ "event":"charge.success", "data":{"reference":"abc", "domain":"test"}}');
 const current=signed(raw),now=Math.floor(Date.now()/1000);
 const one=provider.handleWebhook(raw,current),two=provider.handleWebhook(raw,signed(raw,now-1));
 expect(one.eventType).toBe('charge.success');expect(two.eventId).toBe(one.eventId);
 const rotated=current.replace(',v1=',',v1=whk_previous:'+ '0'.repeat(128)+',v1=');
 expect(provider.handleWebhook(raw,rotated).eventId).toBe(one.eventId);
});
test('modern signatures reject modified bytes, stale/future timestamps, duplicate timestamps and malformed keys',()=>{
 const provider=new PaystackAdapter({...config,webhookSecret}),raw=Buffer.from('{"event":"charge.success","data":{"domain":"test"}}');
 const signature=signed(raw),now=Math.floor(Date.now()/1000);
 expect(()=>provider.handleWebhook(Buffer.concat([raw,Buffer.from(' ')]),signature)).toThrow();
 for(const invalid of [signed(raw,now-301),signed(raw,now+301),signature+',t='+now,signature.replace('whk_fixture','unknown'),signed(raw,now,'whsec_wrongFictionalSecret')])expect(()=>provider.handleWebhook(raw,invalid)).toThrow();
});
test('configured modern verification cannot downgrade to the raw legacy HMAC',()=>{
 const raw=Buffer.from('{"event":"charge.success","data":{"domain":"test"}}');
 const legacy=createHmac('sha512',secret).update(raw).digest('hex');
 expect(()=>new PaystackAdapter({...config,webhookSecret}).handleWebhook(raw,legacy)).toThrow();
 expect(()=>new PaystackAdapter(config).handleWebhook(raw,signed(raw))).toThrow();
 expect(()=>new PaystackAdapter({...config,webhookSecret:'invalid'})).toThrow();
 const live=Buffer.from('{"event":"charge.success","data":{"domain":"live"}}');
 expect(()=>new PaystackAdapter({...config,webhookSecret}).handleWebhook(live,signed(live))).toThrow();
});
test('checkout binds provider reference and rejects credential-bearing redirects',async()=>{
 const body={reference:'abc-123',email:'test@example.test',amountMinor:10000n,currency:'NGN',method:'card'};
 const make=url=>new PaystackAdapter(config,async()=>Response.json({status:true,data:{reference:body.reference,authorization_url:url}}));
 expect((await make('https://checkout.paystack.com/abc').createCheckout(body)).reference).toBe('abc-123');
 await expect(make('https://evil.example/abc').createCheckout(body)).rejects.toMatchObject({ambiguous:true});
 await expect(make('https://user:pass@checkout.paystack.com/abc').createCheckout(body)).rejects.toThrow();
});

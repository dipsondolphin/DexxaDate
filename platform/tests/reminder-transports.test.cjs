const {BillingReminderTransport}=require('../dist/billing-reminders');
const originalFetch=global.fetch;
afterEach(()=>{global.fetch=originalFetch});
test('Resend requests preserve an idempotency key and require provider acceptance',async()=>{
 process.env.BILLING_RESEND_URL='https://api.resend.com/emails';process.env.BILLING_RESEND_KEY='re_test';process.env.BILLING_EMAIL_FROM='billing@example.test';
 const requests=[];
 global.fetch=async(url,options)=>{requests.push({url,options});return Response.json({id:'receipt-123'})};
 const transport=new BillingReminderTransport();
 expect(await transport.email('reminder-1','verified@example.test',{subject:'Membership',text:'Review Billing'})).toBe('receipt-123');
 expect(requests[0].options.headers['Idempotency-Key']).toBe('dexxadate-billing/reminder-1');
 expect(JSON.parse(requests[0].options.body).to).toEqual(['verified@example.test']);
 global.fetch=async()=>Response.json({message:'rejected'},{status:429});
 await expect(transport.email('reminder-1','verified@example.test',{subject:'Membership',text:'Review Billing'})).rejects.toThrow();
});
test('FCM uses OAuth authorization and a stable reminder identifier',async()=>{
 process.env.BILLING_FCM_ORIGIN='https://fcm.googleapis.com';process.env.BILLING_FCM_PROJECT_ID='dexxa-test';
 const transport=new BillingReminderTransport();
 transport.google={getAccessToken:async()=> 'oauth-fixture'};
 let request;
 global.fetch=async(url,options)=>{request={url,options};return Response.json({name:'projects/dexxa-test/messages/message1'})};
 await transport.push('reminder-1','device-fixture',{subject:'Membership',text:'Review Billing'});
 expect(request.url).toBe('https://fcm.googleapis.com/v1/projects/dexxa-test/messages:send');
 expect(request.options.headers.Authorization).toBe('Bearer oauth-fixture');
 expect(JSON.parse(request.options.body).message.data.billingReminderId).toBe('reminder-1');
});

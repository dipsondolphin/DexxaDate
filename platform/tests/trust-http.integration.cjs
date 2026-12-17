const {randomBytes,randomUUID}=require('node:crypto');
const {PrismaClient}=require('@prisma/client');
const {createServer}=require('node:http');
if(!process.env.PRICING_TEST_DATABASE_URL)throw Error('Disposable database required');
process.env.DATABASE_URL=process.env.PRICING_TEST_DATABASE_URL;
process.env.CONTACT_VERIFICATION_ENABLED='true';process.env.TRUST_ENVIRONMENT='SANDBOX';
process.env.TRUST_REDIS_URL=process.env.TRUST_TEST_REDIS_URL??'redis://127.0.0.1:56389/2';process.env.OTP_HASH_KEY=randomBytes(48).toString('hex');
process.env.TRUST_HANDOFF_KEY=randomBytes(32).toString('hex');process.env.TRUST_HANDOFF_INTERNAL_SECRET=randomBytes(48).toString('hex');
process.env.TOKEN_SECRET=randomBytes(48).toString('hex');process.env.TRUST_NOTICE_VERSION='http-qa';delete process.env.TRUST_AWS_REGION;
process.env.TRUST_WORKER_ENABLED='false';process.env.DOJAH_ENABLED='false';process.env.SMILE_ENABLED='false';process.env.SUMSUB_ENABLED='false';
let app,authority,url,member=randomUUID(),mfa=false;const db=new PrismaClient();
beforeAll(async()=>{
 authority=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({sub:member,exp:Math.floor(Date.now()/1000)+600,mfaEnabled:mfa,mfaMethod:mfa?'totp':null}));});
 await new Promise(resolve=>authority.listen(0,'127.0.0.1',resolve));
 process.env.PRICING_SESSION_URL='http://127.0.0.1:'+authority.address().port+'/internal/session';
 app=await require('../dist/main').createApp();await app.listen(0,'127.0.0.1');url=await app.getUrl();
});
afterAll(async()=>{await app?.close();await db.$disconnect();await new Promise(resolve=>authority?.close(resolve));});
const post=(path,body,auth='Bearer qa-session')=>fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify(body)});
test('all trust member routes require a session; internal handoff never accepts a member token',async()=>{
 expect((await fetch(url+'/verification')).status).toBe(401);
 expect((await post('/verification/contact/request',{phone:'bad',device:'bad'})).status).toBe(400);
 expect((await post('/internal/verification/tickets/consume',{ticket:'a'.repeat(43)})).status).toBe(403);
});
test('camera handoff is encrypted, short-lived, single-use and carries the selected destination',async()=>{
 const start=await post('/verification/camera-tickets',{purpose:'IDENTITY'});expect(start.status).toBe(201);
 const ticket=await start.json();expect(ticket).toMatchObject({expiresIn:60});expect(ticket).not.toHaveProperty('authorization');
 const body={ticket:ticket.ticket},secret='Bearer '+process.env.TRUST_HANDOFF_INTERNAL_SECRET;
 const consumed=await post('/internal/verification/tickets/consume',body,secret);expect(consumed.status).toBe(201);
 expect(await consumed.json()).toEqual({authorization:'Bearer qa-session',purpose:'IDENTITY'});
 expect((await post('/internal/verification/tickets/consume',body,secret)).status).toBe(401);
});
test('admin trust requires both assigned role and authenticator sign-in',async()=>{
 expect((await fetch(url+'/admin/trust',{headers:{Authorization:'Bearer qa-session'}})).status).toBe(403);
 await db.staffRoleAssignment.create({data:{memberId:member,role:'TRUST_REVIEWER',grantedBy:randomUUID()}});
 expect((await fetch(url+'/admin/trust',{headers:{Authorization:'Bearer qa-session'}})).status).toBe(403);
 mfa=true;expect((await fetch(url+'/admin/trust',{headers:{Authorization:'Bearer qa-session'}})).status).toBe(200);
 expect((await fetch(url+'/admin/trust/metrics',{headers:{Authorization:'Bearer qa-session'}})).status).toBe(200);
});
test('photo and identity activation flags are enforced; health exposes no sensitive state',async()=>{
 expect((await post('/verification/photos',{requestKey:randomUUID(),photoIds:[randomUUID(),randomUUID(),randomUUID()]})).status).toBe(403);
 expect((await post('/verification/identity',{requestKey:randomUUID(),country:'NG',documentType:'NIN'})).status).toBe(403);
 const health=await fetch(url+'/health');expect(await health.json()).toEqual({status:'ok'});expect(health.headers.get('x-request-id')).toMatch(/^[a-f0-9-]{36}$/);
 expect((await fetch(url+'/health/ready')).status).toBe(200);
});

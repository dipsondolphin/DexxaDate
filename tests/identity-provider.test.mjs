import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {identityConfig,identityDecision,verifyIdentityWebhook,safeIdentityUrl,stripeIdentity} from '../services/identity-provider.mjs';
const config=identityConfig({IDENTITY_MODE:'live',IDENTITY_LIVE_ENABLED:'true',IDENTITY_PUBLIC_URL:'https://solace.example',IDENTITY_COUNTRIES:'NG,GB,US',STRIPE_IDENTITY_SECRET_KEY:'rk_live_'+'A'.repeat(24),STRIPE_IDENTITY_WEBHOOK_SECRET:'whsec_'+'B'.repeat(24),IDENTITY_FINGERPRINT_KEY:'ab'.repeat(32)});
const attempt={id:'11111111-1111-1111-1111-111111111111',account:'account',provider_session_id:'vs_1234567890',mode:'live'};
const result=()=>({id:attempt.provider_session_id,object:'identity.verification_session',client_reference_id:attempt.account,metadata:{solace_attempt:attempt.id},livemode:true,type:'document',status:'verified',options:{document:{require_live_capture:true,require_matching_selfie:true}},verified_outputs:{dob:{year:1995,month:5,day:10}},last_verification_report:{object:'identity.verification_report',verification_session:attempt.provider_session_id,livemode:true,document:{status:'verified',number:'PRIVATE-DOCUMENT-1',type:'passport',issuing_country:'NG',expiration_date:{year:2030,month:1,day:1}},selfie:{status:'verified'}}});
test('identity activation requires dedicated matching keys, HTTPS, country scope and explicit live activation',()=>{
 assert.equal(identityConfig({}).ready,false);assert.equal(config.ready,true);
 for(const change of [{IDENTITY_LIVE_ENABLED:'false'},{IDENTITY_PUBLIC_URL:'http://solace.example'},{STRIPE_IDENTITY_SECRET_KEY:'sk_live_'+'A'.repeat(24)},{STRIPE_IDENTITY_SECRET_KEY:'rk_test_'+'A'.repeat(24)},{IDENTITY_COUNTRIES:''}])assert.equal(identityConfig({...{IDENTITY_MODE:'live',IDENTITY_LIVE_ENABLED:'true',IDENTITY_PUBLIC_URL:'https://solace.example',IDENTITY_COUNTRIES:'NG',STRIPE_IDENTITY_SECRET_KEY:config.key,STRIPE_IDENTITY_WEBHOOK_SECRET:config.webhook,IDENTITY_FINGERPRINT_KEY:config.fingerprintKey},...change}).ready,false);
 for(const bad of ['http://verify.stripe.com/start/test','https://verify.stripe.com.evil.test/start/test','https://verify.stripe.com@evil.test/start/test','javascript:alert(1)','https://verify.stripe.com:8443/start/test'])assert.throws(()=>safeIdentityUrl(bad));assert.equal(safeIdentityUrl('https://verify.stripe.com/start/test'),'https://verify.stripe.com/start/test');
});
test('identity requires a bound live document, camera capture, matching selfie, adult age and usable identity details',()=>{
 const clock=Date.UTC(2026,10,6),r=result(),d=identityDecision(r,attempt,config,clock);assert.equal(d.status,'verified');assert.equal(d.fingerprint.length,64);assert.ok(!JSON.stringify(d).includes('PRIVATE-DOCUMENT'));assert.ok(!JSON.stringify(d).includes('"year":1995'));
 const duplicate=result();duplicate.last_verification_report.document.number='private document 1';assert.equal(identityDecision(duplicate,attempt,config,clock).fingerprint,d.fingerprint);
 for(const mutate of [r=>r.client_reference_id='someone-else',r=>r.metadata.solace_attempt='other',r=>r.livemode=false]){const v=result();mutate(v);assert.throws(()=>identityDecision(v,attempt,config,clock));}
 for(const mutate of [r=>delete r.verified_outputs.dob,r=>r.verified_outputs.dob={year:1995,month:2,day:30},r=>r.last_verification_report.selfie.status='unverified',r=>r.options.document.require_live_capture=false,r=>delete r.last_verification_report.document.number]){const v=result();mutate(v);assert.equal(identityDecision(v,attempt,config,clock).status,'needs_review');}
 const young=result();young.verified_outputs.dob={year:2008,month:11,day:7};assert.equal(identityDecision(young,attempt,config,clock).reason,'underage');young.verified_outputs.dob.day=6;assert.equal(identityDecision(young,attempt,config,clock).status,'verified');
 const expired=result();expired.last_verification_report.document.expiration_date={year:2026,month:11,day:5};assert.equal(identityDecision(expired,attempt,config,clock).reason,'document_expired');
 const sandbox=result();sandbox.livemode=false;sandbox.last_verification_report.livemode=false;assert.equal(identityDecision(sandbox,{...attempt,mode:'test'},config,clock).status,'test_verified');
});
test('identity webhooks authenticate exact raw bytes, reject stale/future signatures and require the configured mode',()=>{
 const raw=Buffer.from('{ "id":"evt_1234567890", "type":"identity.verification_session.verified", "livemode":true }'),timestamp=Math.floor(Date.now()/1000);
 const signature=(body,time=timestamp)=>'t='+time+',v1='+createHmac('sha256',config.webhook).update(time+'.').update(body).digest('hex');assert.equal(verifyIdentityWebhook(raw,signature(raw),config).id,'evt_1234567890');
 for(const header of [signature(raw,timestamp-301),signature(raw,timestamp+301),'t='+timestamp+',v1='+'00'.repeat(32),signature(raw)+',t='+timestamp])assert.throws(()=>verifyIdentityWebhook(raw,header,config));
 assert.throws(()=>verifyIdentityWebhook(Buffer.from(JSON.stringify(JSON.parse(raw))),signature(raw),config));const test=Buffer.from(raw.toString().replace('true','false'));assert.throws(()=>verifyIdentityWebhook(test,signature(test),config));
});
test('identity adapter pins the API, requests private results, uses idempotency and never follows redirects',async()=>{
 const calls=[],p=stripeIdentity(config,{fetcher:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({id:attempt.provider_session_id}));}});
 await p.create(attempt);await p.retrieve(attempt.provider_session_id);await p.redact(attempt.provider_session_id,attempt.id);
 assert.ok(calls.every(c=>c.url.startsWith('https://api.stripe.com/v1/identity/')&&c.options.redirect==='error'));assert.equal(calls[0].options.body.get('options[document][require_live_capture]'),'true');assert.equal(calls[0].options.body.get('options[document][require_matching_selfie]'),'true');assert.equal(calls[0].options.headers['Idempotency-Key'],'solace-identity-'+attempt.id);assert.ok(calls[1].url.includes('verified_outputs.dob'));assert.ok(calls[1].url.includes('last_verification_report.document.number'));
 assert.throws(()=>p.retrieve('https://evil.test/'));const down=stripeIdentity(config,{fetcher:async()=>new Response('PRIVATE PROVIDER ERROR',{status:503})});await assert.rejects(()=>down.create(attempt),e=>e.status===503&&!e.message.includes('PRIVATE PROVIDER'));
});

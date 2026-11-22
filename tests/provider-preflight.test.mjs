import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, writeFile, unlink, rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {coreProviderIds, providerIds, providerPreflight} from '../services/provider-preflight.mjs';

const config = {
  BILLING_MODE:'live', BILLING_LIVE_ENABLED:'true', BILLING_PRICES_APPROVED:'true', BILLING_USD_ENABLED:'true',
  BILLING_PUBLIC_URL:'https://members.dexxabyte.com', BILLING_COUNTRIES:'NG,US',
  BILLING_ENCRYPTION_KEY:'0a'.repeat(32),
  STRIPE_BILLING_SECRET_KEY:'sk_live_fictionalStripeCredential', STRIPE_BILLING_WEBHOOK_SECRET:'whsec_fictionalStripeSigning',
  PAYSTACK_BILLING_SECRET_KEY:'sk_live_fictionalPaystackCredential', PAYSTACK_BILLING_WEBHOOK_SECRET:'whsec_fictionalPaystackSigning',
  FLUTTERWAVE_BILLING_SECRET_KEY:'FLWSECK-FictionalFlutterwaveCredential', FLUTTERWAVE_BILLING_WEBHOOK_HASH:'fictional-flutterwave-hash'.repeat(2),
  IDENTITY_MODE:'live', IDENTITY_LIVE_ENABLED:'true', IDENTITY_PUBLIC_URL:'https://members.dexxabyte.com',
  IDENTITY_COUNTRIES:'NG,US', IDENTITY_FINGERPRINT_KEY:'0b'.repeat(32),
  STRIPE_IDENTITY_SECRET_KEY:'rk_live_fictionalIdentityCredential', STRIPE_IDENTITY_WEBHOOK_SECRET:'whsec_fictionalIdentitySigning',
  AUTH_EMAIL_MODE:'resend', AUTH_EMAIL_KEY:'0c'.repeat(32), AUTH_PUBLIC_URL:'https://members.dexxabyte.com',
  AUTH_EMAIL_FROM:'Fictional <security@dexxabyte.com>', RESEND_API_KEY:'re_FictionalRecoveryCredential',
  NOTIFICATION_EMAIL_MODE:'resend', NOTIFICATION_LIVE_ENABLED:'true',
  NOTIFICATION_ENCRYPTION_KEY:'0d'.repeat(32), NOTIFICATION_PUBLIC_URL:'https://members.dexxabyte.com',
  NOTIFICATION_EMAIL_FROM:'Fictional <updates@dexxabyte.com>', RESEND_NOTIFICATION_KEY:'re_FictionalNotificationsCredential',
  CALLS_MODE:'live', CALLS_LIVE_ENABLED:'true', CALLS_PUBLIC_URL:'https://members.dexxabyte.com',
  CALLS_TURN_URLS:'turn:relay.dexxabyte.com:3478?transport=udp,turns:relay.dexxabyte.com:5349?transport=tcp',
  CALLS_TURN_SECRET:'fictional-turn-secret-'.repeat(3), CALLS_TURN_SEPARATE_CONFIRMED:'true', CALLS_TURN_VALIDATED:'true',
};

const states = result => Object.fromEntries(result.providers.map(row=>[row.id,row.state]));

test('preflight checks live prerequisites and preserves explicit test and off states', () => {
  const empty=providerPreflight();
  assert.equal(empty.ok,false);
  assert.equal(empty.providers.length,7);
  assert.ok(empty.providers.every(row=>row.state==='off'));
  const live=providerPreflight({env:config});
  assert.equal(live.ok,true);
  assert.equal(live.check,'configuration_only');
  assert.equal(live.wiring.state,'not_checked');
  assert.deepEqual(Object.keys(states(live)),providerIds);
  assert.ok(live.providers.every(row=>row.state==='configured'&&!row.issues.length));
  const testEnv={...config,BILLING_MODE:'test',STRIPE_BILLING_SECRET_KEY:'sk_test_fictionalStripeCredential',
    BILLING_LIVE_ENABLED:'false',BILLING_PRICES_APPROVED:'false',
    IDENTITY_MODE:'test',STRIPE_IDENTITY_SECRET_KEY:'rk_test_fictionalIdentityCredential',
    IDENTITY_LIVE_ENABLED:'false',CALLS_MODE:'test',CALLS_TEST_DIRECT_ENABLED:'true',CALLS_PUBLIC_URL:'http://127.0.0.1:4173'};
  const sandbox=providerPreflight({env:testEnv,required:['stripe','stripe-identity','turn-relay']});
  assert.equal(sandbox.ok,false);
  for (const id of ['stripe','stripe-identity','turn-relay']) assert.equal(states(sandbox)[id],'test_only');
  assert.equal(providerPreflight({env:testEnv,required:['notification-email']}).ok,true);
});

test('preflight flags country typos, placeholder origins, missing webhook keys and unverified relay settings', () => {
  const result=providerPreflight({env:{...config,
    BILLING_COUNTRIES:'NG,XX', STRIPE_BILLING_WEBHOOK_SECRET:'',
    IDENTITY_PUBLIC_URL:'https://placeholder.example', CALLS_TURN_VALIDATED:'false',
    RESEND_NOTIFICATION_KEY:config.RESEND_API_KEY,
  }});
  const issues=id=>result.providers.find(provider=>provider.id===id).issues;
  assert.equal(result.ok,false);
  assert.deepEqual(issues('stripe'),['BILLING_COUNTRIES','STRIPE_BILLING_WEBHOOK_SECRET']);
  assert.deepEqual(issues('stripe-identity'),['IDENTITY_PUBLIC_URL']);
  assert.deepEqual(issues('turn-relay'),['CALLS_TURN_VALIDATED']);
  assert.deepEqual(issues('notification-email'),['RESEND_NOTIFICATION_KEY']);
  assert.equal(states(result)['account-email'],'configured');
  for (const host of ['relay.example.com','relay..invalid-domain.com','MEMBERS.DEXXABYTE.COM.']) {
    const relay=providerPreflight({env:{...config,CALLS_TURN_URLS:`turn:${host}:3478?transport=udp`}})
      .providers.find(row=>row.id==='turn-relay');
    assert.deepEqual(relay.issues,['CALLS_TURN_URLS']);
  }
});

test('core staging requires sandbox payments and identity, recovery email and one app origin', () => {
  const env={...config, BILLING_MODE:'test', IDENTITY_MODE:'test',
    BILLING_LIVE_ENABLED:'false', IDENTITY_LIVE_ENABLED:'false',
    STRIPE_BILLING_SECRET_KEY:'sk_test_fictionalStripeCredential',
    PAYSTACK_BILLING_SECRET_KEY:'sk_test_fictionalPaystackCredential',
    FLUTTERWAVE_BILLING_SECRET_KEY:'FLWSECK_TEST-FictionalFlutterwaveCredential',
    STRIPE_IDENTITY_SECRET_KEY:'rk_test_fictionalIdentityCredential',
    NOTIFICATION_EMAIL_MODE:'local', CALLS_MODE:'off'};
  const required=coreProviderIds, coreStage='sandbox';
  assert.equal(providerPreflight({env,required,coreStage}).ok,true);
  assert.equal(providerPreflight({env:config,required,coreStage}).ok,false);
  assert.equal(providerPreflight({env,required,coreStage:'production'}).ok,false);
  assert.equal(providerPreflight({env:config,required,coreStage:'production'}).ok,true);
  assert.equal(providerPreflight({env:{...env,AUTH_EMAIL_MODE:'local'},required,coreStage}).ok,false);
  const wrongOrigin=providerPreflight({env:{...env,BILLING_PUBLIC_URL:'https://other.dexxabyte.com'},required,coreStage});
  assert.equal(wrongOrigin.ok,false);
  assert.deepEqual(wrongOrigin.wiring.issues,[{check:'core_public_origin_differs',field:'BILLING_PUBLIC_URL'}]);
  const services={
    auth:{environment:{...env,DB_PATH:'/data/auth.sqlite'},volumes:[{source:'auth-data',target:'/data'}]},
    'auth-mail-worker':{environment:{...env,AUTH_DB_PATH:'/data/auth.sqlite'},volumes:[{source:'auth-data',target:'/data'}]},
    membership:{environment:env},
    web:{build:{args:{SOLACE_RELEASE:'preview'}}},
  };
  const scoped = Object.fromEntries(Object.entries(services).map(([name,service]) => [name, {
    ...service,
    ...(service.environment ? {environment:Object.fromEntries(Object.entries(service.environment).filter(([key]) =>
      name==='membership' ? key.includes('BILLING') : key.startsWith('AUTH_')||key==='RESEND_API_KEY'||
      (name==='auth'&&(key.includes('IDENTITY')||key==='DB_PATH'))))} : {}),
  }]));
  assert.deepEqual(providerPreflight({services:scoped,required,coreStage}).wiring.issues,
    [{check:'core_web_build_required',field:'SOLACE_RELEASE'}]);
  scoped.web.build.args.SOLACE_RELEASE='core';
  assert.equal(providerPreflight({services:scoped,required,coreStage}).ok,true);

  scoped['https-edge']={environment:{SOLACE_HOST:'members.dexxabyte.com'}};
  scoped.auth.environment.TOKEN_SECRET='a5'.repeat(24);
  for (const field of ['MFA_ENCRYPTION_KEY','PRIVACY_EXPORT_KEY','NOTIFICATION_ENCRYPTION_KEY']) {
    scoped.auth.environment[field]='a6'.repeat(32);
  }
  scoped.profiles={environment:{MEDIA_ENCRYPTION_KEY:'a7'.repeat(32)}};
  scoped.relationships={environment:{CHAT_PHOTO_ENCRYPTION_KEY:'a8'.repeat(32),VOICE_ENCRYPTION_KEY:'a9'.repeat(32)}};
  const preflight=()=>providerPreflight({services:scoped,required,coreStage,httpsEdge:true});
  assert.equal(preflight().ok,true);
  scoped['https-edge'].environment.SOLACE_HOST='other.dexxabyte.com';
  scoped.web.ports=[{host_ip:'0.0.0.0',published:'8080',target:8080}];
  delete scoped.profiles.environment.MEDIA_ENCRYPTION_KEY;
  assert.deepEqual(preflight().wiring.issues,[
    {check:'core_https_host_must_match_app_origin',field:'SOLACE_HOST'},
    {check:'core_public_ports_must_use_https_edge'},
    {check:'core_key_required',field:'MEDIA_ENCRYPTION_KEY'},
  ]);
});

test('resolved Compose checks find missing or mismatched workers and provider secrets in other services or build arguments', () => {
  const mailEnv=Object.fromEntries(['AUTH_EMAIL_MODE','AUTH_EMAIL_KEY','RESEND_API_KEY','AUTH_EMAIL_FROM','AUTH_PUBLIC_URL']
    .map(field=>[field,config[field]]));
  const services={
    auth:{environment:{...mailEnv,DB_PATH:'/data/auth.sqlite'},volumes:[{source:'auth-data',target:'/data'}]},
    'auth-mail-worker':{environment:{...mailEnv,AUTH_DB_PATH:'/data/auth.sqlite'},volumes:[{source:'auth-data',target:'/data'}]},
  };
  const required=['account-email'];
  assert.equal(providerPreflight({services,required}).ok,true);
  const missing=providerPreflight({services:{auth:services.auth},required});
  assert.deepEqual(missing.wiring.issues,[{check:'account_mail_worker_missing'}]);
  const invalid={
    ...services,
    'auth-mail-worker':{environment:{...mailEnv,AUTH_DB_PATH:'/data/unrelated.sqlite',RESEND_API_KEY:'re_FictionalOtherCredential'}},
    web:{environment:{RESEND_API_KEY:config.RESEND_API_KEY},
      build:{args:{STRIPE_IDENTITY_SECRET_KEY:config.STRIPE_IDENTITY_SECRET_KEY}}},
  };
  const result=providerPreflight({services:invalid,required});
  assert.equal(result.ok,false);
  assert.deepEqual(result.wiring.issues,[
    {check:'credential_in_image_build',field:'STRIPE_IDENTITY_SECRET_KEY'},
    {check:'credential_service_scope',field:'RESEND_API_KEY'},
    {check:'account_mail_worker_configuration_differs'},
    {check:'account_mail_worker_database_differs'},
  ]);
  assert.doesNotMatch(JSON.stringify(result),/fictional|dexxabyte\.com|unrelated\.sqlite/i);
});

test('CLI exits with a redacted report even for incomplete or malicious configuration', () => {
  const run=(args, changes)=>spawnSync(process.execPath,['scripts/provider-preflight.mjs',...args],{
    encoding:'utf8',env:{...process.env,...config,...changes},
  });
  const good=run(['--json'],{});
  assert.equal(good.status,0);
  assert.doesNotMatch(good.stdout,/fictional|dexxabyte\.com/i);
  const bad=run(['--json'],{BILLING_MODE:'untrusted-mode-[redaction_probe]'});
  assert.equal(bad.status,1);
  assert.equal(JSON.parse(bad.stdout).ok,false);
  assert.doesNotMatch(bad.stdout+bad.stderr,/redaction_probe|fictional/i);
  const invalid=run(['--require','credential_shaped_probe'],{});
  assert.equal(invalid.status,2);
  assert.doesNotMatch(invalid.stdout+invalid.stderr,/credential_shaped_probe/);
});

test('CLI reads an explicit environment file and keeps process overrides', async () => {
  const directory=await mkdtemp(join(tmpdir(),'solace-provider-preflight-'));
  const file=join(directory,'provider config.env');
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!(name.toUpperCase() in config)));
  const run=changes=>spawnSync(process.execPath,['scripts/provider-preflight.mjs','--env-file',file,
    '--require','account-email','--json'],{encoding:'utf8',env:{...env,...changes}});
  try {
    await writeFile(file,Object.keys(config).filter(name=>name.startsWith('AUTH_')||name==='RESEND_API_KEY')
      .map(name=>`${name}="${config[name]}"`).join('\n'));
    const ready=run({});
    assert.equal(ready.status,0);
    assert.equal(states(JSON.parse(ready.stdout))['account-email'],'configured');
    const off=run({AUTH_EMAIL_MODE:'disabled'});
    assert.equal(off.status,1);
    assert.equal(states(JSON.parse(off.stdout))['account-email'],'off');
    assert.doesNotMatch(ready.stdout+ready.stderr,/Fictional|dexxabyte\.com|provider config\.env/i);
  } finally {
    await unlink(file);
    await rmdir(directory);
  }
});

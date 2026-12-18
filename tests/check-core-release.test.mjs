import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkCoreRelease} from '../scripts/check-core-release.mjs';

test('member check compares profile and inbox ownership and confines the session to the two LAN requests',async()=>{
  const base=fixture({billingMode:'off',lan:true});
  const url='https://192.168.100.68:8443';
  let account='sample';
  const paths=[];
  const fetcher=async(target,options)=>{
    if(!options.headers?.Authorization)return base.fetcher(target,options);
    const parsed=new URL(target);
    assert.equal(parsed.origin,url);
    assert.equal(options.redirect,'manual');
    paths.push(parsed.pathname);
    return Response.json(parsed.pathname==='/api/profiles/me'?{id:'sample'}:{account,items:[]},{headers:{'Cache-Control':'no-store'}});
  };
  const options={fetcher,memberToken:'test-session'};
  assert.equal((await checkCoreRelease(url,'lan',options)).ok,true);
  assert.deepEqual(paths,['/api/profiles/me','/api/relationships/conversations']);
  account='unrelated';
  assert.equal((await checkCoreRelease(url,'lan',options)).ok,false);
  await assert.rejects(checkCoreRelease(origin,'production',options),/LAN origin/);
});

const origin='https://members.dexxabyte.com';

test('release checks distinguish an unreachable app from one returning service errors',async()=>{
  const offline=await checkCoreRelease(origin,'sandbox',{fetcher:async target=>{
    if(new URL(target).protocol==='http:')return new Response(null,{status:308,headers:{location:origin+'/'}});
    throw new TypeError('fetch failed');
  }});
  assert.equal(offline.ok,false);
  assert.equal(offline.receivedAppResponse,false);
  const unavailable=await checkCoreRelease(origin,'sandbox',{fetcher:async()=>new Response(null,{status:503})});
  assert.equal(unavailable.ok,false);
  assert.equal(unavailable.receivedAppResponse,true);
});

function fixture({build='core',billingMode='test',unsignedCheckout=401,lan=false,billingPortal}={}) {
  const requested=[];
  const html=`<meta name="solace-release" content="${build}"><script src="/assets/index-aa.js"></script>`;
  const webHeaders={
    'content-type':'text/html',
    'content-security-policy':"frame-ancestors 'none'",
    'x-content-type-options':'nosniff',
    'x-frame-options':'DENY',
    'strict-transport-security':'max-age=31536000',
  };
  const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
  const fetcher=async (target,options)=>{
    requested.push({target,options});
    const url=new URL(target);
    if (url.protocol==='http:') return new Response(null,{status:308,headers:{location:'https://'+url.host+'/'}});
    if(url.origin===billingPortal){
      switch(url.pathname){
        case '/': return new Response(html,{headers:{...webHeaders,'referrer-policy':'no-referrer'}});
        case '/health': return json({status:'ok'});
        case '/api/billing/me': return json({message:'Please sign in to continue'},401);
        case '/api/session/login': return json({message:'Please reopen this page and try again'},403);
      }
    }
    switch (url.pathname) {
      case '/': return new Response(html,{headers:webHeaders});
      case '/assets/index-aa.js': return new Response(null,{headers:{'content-type':'text/javascript'}});
      case '/api/auth/email/capabilities': return json(lan?{mode:'disabled',ready:false}:{mode:'resend',ready:true});
      case '/api/membership/catalog': return json({
        billingMode,checkoutEnabled:billingMode!=='off',checkoutCountries:['NG'],checkoutProviders:['stripe','paystack','flutterwave'],
        billingPortalUrl:billingPortal?billingPortal+'/?view=membership':null,
        plans:[{id:'free',monthly:{USD:0}},{id:'plus',monthly:{USD:999}}],
      });
      case '/api/profiles/me':
      case '/api/relationships/staff/me': return json({error:'Sign in required'},401);
      case '/api/auth/internal/session': return json({error:'Not found'},404);
      case '/api/auth/identity/webhook': return lan
        ? json({error:'Identity webhook is not configured'},503)
        : json({error:'Invalid webhook signature'},400);
      case '/api/platform/billing/webhooks/stripe':
      case '/api/platform/billing/webhooks/paystack':
      case '/api/platform/billing/webhooks/flutterwave':
        return json({message:'Missing signed delivery'},400);
      default: return json({error:'Invalid webhook signature'},unsignedCheckout);
    }
  };
  return {fetcher,requested};
}

test('public cutover checks both domains, the portal link and signed webhook requirements',async()=>{
  const billingPortal='https://billing.dexxabyte.com';
  const {fetcher,requested}=fixture({billingMode:'off',billingPortal});
  const report=await checkCoreRelease(origin,'production',{fetcher,billingPortal});
  assert.equal(report.ok,true);
  assert.equal(report.results.length,16);
  const payments=requested.filter(({target})=>target.includes('/billing/webhooks/'));
  assert.equal(payments.length,3);
  assert.ok(payments.every(({target,options})=>target.startsWith(origin+'/api/platform/')&&options.body==='{}'));
  assert.ok(requested.every(({options})=>options.headers['User-Agent']==='DexxaDateReleaseCheck/1.0'));

  const edgeDenial=await checkCoreRelease(origin,'production',{billingPortal,fetcher:async(target,options)=>
    target===billingPortal+'/api/session/login'
      ?new Response('Blocked',{status:403,headers:{'Content-Type':'text/html','Server':'cloudflare','CF-Ray':'example'}})
      :fetcher(target,options)});
  assert.equal(edgeDenial.ok,true);

  const rejectUnsigned=await checkCoreRelease(origin,'production',{billingPortal,fetcher:async(target,options)=>
    target.endsWith('/webhooks/stripe')?Response.json({received:true}):fetcher(target,options)});
  assert.deepEqual(rejectUnsigned.results.filter(row=>!row.ok).map(row=>row.name),['stripe callback rejects unsigned requests']);
  const legacyStillEnabled=await checkCoreRelease(origin,'production',{...fixture({billingMode:'live',billingPortal}),billingPortal});
  assert.equal(legacyStillEnabled.results.find(row=>row.name==='USD checkout').ok,false);
  await assert.rejects(checkCoreRelease(origin,'sandbox',{fetcher,billingPortal:origin}),/separate public HTTPS hostnames/);
  await assert.rejects(checkCoreRelease(origin,'sandbox',{fetcher,billingPortal:'https://192.168.100.68'}),/separate public HTTPS hostnames/);
});

test('staging checks are unauthenticated, do not follow redirects, and reject the demo or live checkout', async()=>{
  const {fetcher,requested}=fixture();
  const passing=await checkCoreRelease(origin,'sandbox',{fetcher});
  assert.equal(passing.ok,true);
  assert.equal(passing.results.length,11);
  assert.ok(requested.every(({options})=>options.redirect==='manual'&&!options.headers?.Authorization));
  const callbacks=requested.filter(({options})=>options.method==='POST');
  assert.equal(callbacks.length,4);
  assert.ok(callbacks.every(({options})=>options.body==='{}'));
  const {results}=await checkCoreRelease(origin,'sandbox',fixture({build:'preview',billingMode:'live',unsignedCheckout:200}));
  assert.deepEqual(results.filter(row=>!row.ok).map(row=>row.name),[
    'member build and script','USD checkout',
    'stripe callback rejects unsigned requests','paystack callback rejects unsigned requests','flutterwave callback rejects unsigned requests',
  ]);
  await assert.rejects(checkCoreRelease('https://user:private@members.dexxabyte.com','sandbox',{fetcher}),/Invalid app origin/);
});

test('LAN checks use HTTPS on a private IP and require disabled external providers',async()=>{
  const url='https://192.168.100.68:8443';
  const {fetcher,requested}=fixture({billingMode:'off',lan:true});
  assert.equal((await checkCoreRelease(url,'lan',{fetcher})).ok,true);
  assert.ok(requested.every(({target})=>new URL(target).origin===url));
  const misconfigured=await checkCoreRelease(url,'lan',fixture());
  assert.deepEqual(misconfigured.results.filter(row=>!row.ok).map(row=>row.name),[
    'account email','USD checkout','identity provider disabled',
  ]);
  await assert.rejects(checkCoreRelease('http://192.168.100.68:8443','lan',{fetcher}),/Invalid app origin/);
  await assert.rejects(checkCoreRelease('https://8.8.8.8:8443','lan',{fetcher}),/Invalid app origin/);
});

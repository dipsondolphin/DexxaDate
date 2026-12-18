import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {isIP} from 'node:net';

const usage = 'Usage: node scripts/check-core-release.mjs ORIGIN --stage local|lan|sandbox|production [--wait-seconds N] [--member | --billing-portal HTTPS_ORIGIN]';
const providers = ['stripe','paystack','flutterwave'];
const invalidSignature = 'Invalid webhook signature';

export function isPrivateIPv4(address) {
  const octets=address.split('.');
  if (octets.length!==4 || !octets.every(octet=>/^(0|[1-9]\d{0,2})$/.test(octet)&&Number(octet)<=255)) return false;
  const [first,second]=octets.map(Number);
  return first===10 || (first===172&&second>=16&&second<=31) || (first===192&&second===168);
}

function checkOrigin(input,stage) {
  if (!['local','lan','sandbox','production'].includes(stage)) throw new Error('Invalid stage');
  const url = new URL(input);
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  const protocol = stage==='local' ? 'http:' : 'https:';
  const validAddress=stage==='lan' ? isPrivateIPv4(url.hostname) : (stage==='local')===loopback;
  if (url.protocol!==protocol || !validAddress || (['sandbox','production'].includes(stage)&&url.port) || url.username ||
      url.password || url.pathname!=='/' || url.search || url.hash) throw new Error('Invalid app origin');
  return url;
}

async function readText(response,limit) {
  const reader=response.body?.getReader();
  if (!reader) return '';
  const decoder=new TextDecoder();
  let total=0, text='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) return text+decoder.decode();
      total+=value.byteLength;
      if (total>limit) throw new Error('Response too large');
      text+=decoder.decode(value,{stream:true});
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export async function checkCoreRelease(input,stage,{fetcher=fetch,memberToken,billingPortal}={}) {
  const url=checkOrigin(input,stage);
  if(memberToken!==undefined && (stage!=='lan'||!memberToken.trim()))throw new Error('Member checks require a LAN origin and a test session.');
  const local=stage==='local';
  const lan=stage==='lan';
  const portal=billingPortal===undefined?null:checkOrigin(billingPortal,stage);
  if(portal&&(local||lan||portal.origin===url.origin||[url,portal].some(({hostname})=>
    isIP(hostname.replace(/^\[|\]$/g,''))||!hostname.includes('.')||/\.(?:local|internal|test|invalid|example|localhost)\.?$/i.test(hostname)))) {
    throw new Error('The member app and billing portal require separate public HTTPS hostnames.');
  }
  let receivedAppResponse=false;
  async function request(path,options={},origin=url.origin) {
    const response=await fetcher(origin+path,{
      ...options, headers:{'User-Agent':'DexxaDateReleaseCheck/1.0',...options.headers},
      redirect:'manual',signal:AbortSignal.timeout(5000),
    });
    if(origin===url.origin)receivedAppResponse=true;
    return response;
  }
  async function json(path,status,verify,options,origin=url.origin) {
    const response=await request(path,options,origin);
    if (response.status!==status || !response.headers.get('content-type')?.startsWith('application/json') ||
        !response.headers.get('cache-control')?.includes('no-store')) {
      await response.body?.cancel();
      return false;
    }
    return verify(JSON.parse(await readText(response,64*1024)));
  }
  async function redirectsToHttps(target) {
    const response=await request('/',{},'http://'+target.hostname);
    const location=response.headers.get('location');
    await response.body?.cancel();
    return [301,308].includes(response.status)&&location===target.href;
  }
  async function blocksCrossOriginLogin() {
    const response=await request('/api/session/login',{
      method:'POST',headers:{'Content-Type':'application/json','Origin':'https://untrusted.example'},body:'{}',
    },portal.origin);
    if(response.status!==403) { await response.body?.cancel(); return false; }
    const type=response.headers.get('content-type')??'';
    if(type.startsWith('application/json')&&response.headers.get('cache-control')?.includes('no-store')) {
      return typeof JSON.parse(await readText(response,64*1024)).message==='string';
    }
    await response.body?.cancel();
    return type.startsWith('text/html')&&response.headers.get('server')==='cloudflare'&&Boolean(response.headers.get('cf-ray'));
  }
  const checks = [
    ['member build and script',async()=>{
      const page=await request('/');
      const headers=page.headers;
      const secured=headers.get('content-security-policy')?.includes("frame-ancestors 'none'") &&
        headers.get('x-content-type-options')==='nosniff' &&
        headers.get('x-frame-options')==='DENY';
      const https=local || /(?:^|;\s*)max-age=[1-9]\d*/i.test(headers.get('strict-transport-security') ?? '');
      const html=await readText(page,64*1024);
      const script=html.match(/<script\b[^>]*\bsrc="(\/assets\/[\w-]+\.js)"/)?.[1];
      if (!page.ok || !secured || !https || !headers.get('content-type')?.startsWith('text/html') ||
          !html.includes('<meta name="solace-release" content="core">') || !script) return false;
      const asset=await request(script,{method:'HEAD'});
      await asset.body?.cancel();
      return asset.ok && /^(application|text)\/(javascript|ecmascript)\b/.test(asset.headers.get('content-type')??'');
    }],
    ['account email',()=>json('/api/auth/email/capabilities',200,value=>
      lan ? value.mode==='disabled'&&value.ready===false :
        local ? ['local','disabled'].includes(value.mode)&&typeof value.ready==='boolean' : value.mode==='resend'&&value.ready===true)],
    ['USD checkout',()=>json('/api/membership/catalog',200,value=>{
      if (!Array.isArray(value.plans) || !value.plans.some(plan=>plan.id==='free') ||
          !value.plans.some(plan=>plan.monthly?.USD>0)) return false;
      if (portal) return value.billingMode==='off'&&value.checkoutEnabled===false&&
        value.billingPortalUrl===new URL('/?view=membership',portal).href;
      if (local||lan) return value.billingMode==='off'&&value.checkoutEnabled===false;
      return value.billingMode===(stage==='sandbox'?'test':'live')&&value.checkoutEnabled===true &&
        value.checkoutCountries?.length>0 && providers.every(provider=>value.checkoutProviders?.includes(provider));
    })],
    ['private profiles',()=>json('/api/profiles/me',401,value=>typeof value.error==='string')],
    ['staff access',()=>json('/api/relationships/staff/me',401,value=>typeof value.error==='string')],
    ['internal routes closed',()=>json('/api/auth/internal/session',404,value=>typeof value.error==='string')],
  ];
  if (lan) {
    if(memberToken){
      const options={headers:{Authorization:'Bearer '+memberToken}};
      checks.push(['signed-in profile and inbox',async()=>{
        let profileId;
        const profileOK=await json('/api/profiles/me',200,profile=>{
          profileId=profile?.id;
          return typeof profileId==='string'&&profileId.length>0;
        },options);
        return profileOK&&json('/api/relationships/conversations',200,inbox=>
          inbox.account===profileId&&Array.isArray(inbox.items),options);
      }]);
    }
    const unsigned={method:'POST',headers:{'Content-Type':'application/json'},body:'{}'};
    checks.push(['identity provider disabled',()=>json('/api/auth/identity/webhook',503,
      value=>value.error==='Identity webhook is not configured',unsigned)]);
  }
  if (!local&&!lan) {
    checks.push(['HTTP to HTTPS redirect',()=>redirectsToHttps(url)]);
    const unsigned = {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'};
    checks.push(['identity callback rejects unsigned requests',()=>json(
      '/api/auth/identity/webhook',400,value=>value.error===invalidSignature,unsigned,
    )]);
    for (const provider of providers) {
      checks.push([provider+' callback rejects unsigned requests',()=>portal
        ? json('/api/platform/billing/webhooks/'+provider,400,value=>value.message==='Missing signed delivery',unsigned)
        : json('/api/membership/billing/webhooks/'+provider,401,value=>value.error===invalidSignature,unsigned)]);
    }
  }
  if(portal) checks.push(
    ['billing portal HTTP to HTTPS redirect',()=>redirectsToHttps(portal)],
    ['billing portal HTTPS and privacy headers',async()=>{
      const page=await request('/',{},portal.origin);
      const healthy=page.ok&&page.headers.get('x-frame-options')==='DENY'&&
        page.headers.get('x-content-type-options')==='nosniff'&&page.headers.get('referrer-policy')==='no-referrer'&&
        /(?:^|;\s*)max-age=[1-9]\d*/i.test(page.headers.get('strict-transport-security')??'');
      await page.body?.cancel();
      return healthy;
    }],
    ['billing portal health',()=>json('/health',200,value=>value.status==='ok',{},portal.origin)],
    ['billing portal requires sign-in',()=>json('/api/billing/me',401,value=>typeof value.message==='string',{},portal.origin)],
    ['billing portal blocks cross-origin login',blocksCrossOriginLogin],
  );
  const results=await Promise.all(checks.map(async([name,check])=>{
    try { return {name,ok:Boolean(await check())}; } catch { return {name,ok:false}; }
  }));
  return {ok:results.every(result=>result.ok),receivedAppResponse,results};
}

async function main(args) {
  if (args.length===1&&args[0]==='--help') {console.log(usage);return 0;}
  const member=args.at(-1)==='--member';
  if(member)args=args.slice(0,-1);
  const billingPortal=args.at(-2)==='--billing-portal'?args.at(-1):undefined;
  if(billingPortal!==undefined)args=args.slice(0,-2);
  const [input,stageFlag,stage,waitFlag,wait]=args;
  if (stageFlag!=='--stage'||(args.length!==3&&(args.length!==5||waitFlag!=='--wait-seconds'||!/^[1-9]\d?$/.test(wait)))) {
    console.error(usage);
    return 2;
  }
  try {
    checkOrigin(input,stage);
    if(billingPortal!==undefined)checkOrigin(billingPortal,stage);
  } catch {console.error(usage);return 2;}
  if(billingPortal!==undefined&&(member||!['sandbox','production'].includes(stage))){console.error(usage);return 2;}
  const memberToken=member?process.env.DEXXADATE_QA_TOKEN:undefined;
  if(member&&(stage!=='lan'||!memberToken?.trim())){console.error('Use --member with --stage lan and a QA session in DEXXADATE_QA_TOKEN.');return 2;}
  const deadline=Date.now()+Number(wait??0)*1000;
  let report;
  do {
    try {report=await checkCoreRelease(input,stage,{memberToken,billingPortal});}
    catch {console.error(usage);return 2;}
    if (report.ok||Date.now()>=deadline) break;
    await delay(Math.min(5000,Math.max(0,deadline-Date.now())));
  } while (true);
  if(report.receivedAppResponse){
    for (const {name,ok} of report.results) console.log((ok?'OK  ':'FAIL')+' '+name);
  }else{
    console.error('No HTTP response from the app origin. Check connectivity and certificate trust before assessing the release.');
  }
  return report.ok?0:1;
}

if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.exitCode=await main(process.argv.slice(2));
}

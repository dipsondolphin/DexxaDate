// Isolated test-process preload. Production adapters have no alternate provider URL.
const base=new URL(process.env.SOLACE_BILLING_HTTP_FIXTURE);
if(base.protocol!=='http:'||base.hostname!=='127.0.0.1')throw Error('Local fictional billing provider required');
const original=globalThis.fetch,hosts={'api.stripe.com':'stripe','api.paystack.co':'paystack','api.flutterwave.com':'flutterwave'};
globalThis.fetch=(input,options)=>{const u=new URL(typeof input==='string'?input:input.url),provider=hosts[u.hostname];return provider?original(base.origin+'/'+provider+u.pathname+u.search,options):original(input,options);};

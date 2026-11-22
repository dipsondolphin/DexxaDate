// Test-process preload only. Production code has no provider URL override or verification bypass.
const originalFetch=globalThis.fetch;
const fixture=new URL(process.env.SOLACE_IDENTITY_HTTP_FIXTURE);
if(fixture.protocol!=='http:'||fixture.hostname!=='127.0.0.1')throw Error('Local fictional identity fixture required');
globalThis.fetch=(input,options)=>{
 const url=new URL(typeof input==='string'?input:input.url);
 if(url.origin==='https://api.stripe.com'&&url.pathname.startsWith('/v1/identity/'))return originalFetch(fixture.origin+url.pathname+url.search,options);
 return originalFetch(input,options);
};

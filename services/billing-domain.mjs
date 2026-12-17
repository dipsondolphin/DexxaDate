import {DomainError} from './domain.mjs';
export const billingNoticeVersion='billing-consent-2026-11-06';
export const billingProviders=['stripe','paystack','flutterwave'];
export function billingProviderCredentials(provider, mode, env) {
 const prefix=provider.toUpperCase();
 const keyName=prefix+'_BILLING_SECRET_KEY';
 const webhookName=prefix+(provider==='flutterwave'?'_BILLING_WEBHOOK_HASH':'_BILLING_WEBHOOK_SECRET');
 const key=env[keyName]||'',webhook=env[webhookName]||'';
 const keyValid=['test','live'].includes(mode)&&(provider==='flutterwave'
  ?(mode==='test'?/^FLWSECK_TEST-[A-Za-z0-9_-]{12,}$/:/^FLWSECK-(?!TEST)[A-Za-z0-9_-]{12,}$/).test(key)
  :new RegExp('^sk_'+mode+'_[A-Za-z0-9]{12,}$').test(key));
 const webhookValid=provider==='flutterwave'?webhook.length>=32&&webhook.length<=256:/^whsec_[A-Za-z0-9_-]{12,}$/.test(webhook);
 return {key,webhook,keyName,webhookName,keyValid,webhookValid};
}
export function billingConfig(env=process.env){
 const mode=env.BILLING_MODE||'off';let origin='';try{const u=new URL(env.BILLING_PUBLIC_URL||'');if(u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.hash&&!u.search)origin=u.origin;}catch{}
 const countries=[...new Set((env.BILLING_COUNTRIES||'').split(',').map(c=>c.trim().toUpperCase()).filter(Boolean))];
 const encryptionKey=env.BILLING_ENCRYPTION_KEY||'';
 const base=['test','live'].includes(mode)&&/^[a-f0-9]{64}$/i.test(encryptionKey)&&origin&&countries.length>0&&countries.every(c=>/^[A-Z]{2}$/.test(c))&&env.BILLING_USD_ENABLED==='true'&&(mode!=='live'||env.BILLING_LIVE_ENABLED==='true'&&env.BILLING_PRICES_APPROVED==='true');
 const providers={};
 for(const name of billingProviders){const {key,webhook,keyValid,webhookValid}=billingProviderCredentials(name,mode,env);
  providers[name]={key,webhook,ready:Boolean(base&&keyValid&&webhookValid),recurring:name==='stripe'&&env.BILLING_STRIPE_RECURRING_ENABLED==='true'};
 }
 return{mode,origin,countries,providers,encryptionKey};
}
export function billingCapabilities(config){return{mode:config.mode,noticeVersion:billingNoticeVersion,countries:config.countries,providers:billingProviders.map(id=>({id,available:config.providers[id].ready,modes:config.providers[id].recurring?['prepaid','recurring']:['prepaid']})),checkoutEnabled:billingProviders.some(id=>config.providers[id].ready)};}
export function usdMinor(value){const s=String(value);if(!/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(s))throw new DomainError(409,'Invalid provider amount');const [a,b='']=s.split('.'),n=Number(a)*100+Number(b.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n<=0)throw new DomainError(409,'Invalid provider amount');return n;}
export function addPaidPeriod(start,cycle){const d=new Date(start);if(!Number.isFinite(d.getTime())||!['monthly','annual'].includes(cycle))throw new DomainError(409,'Invalid paid period');const month=d.getUTCMonth()+(cycle==='annual'?12:1),last=new Date(Date.UTC(d.getUTCFullYear(),month+1,0)).getUTCDate();return Date.UTC(d.getUTCFullYear(),month,Math.min(d.getUTCDate(),last),d.getUTCHours(),d.getUTCMinutes(),d.getUTCSeconds(),d.getUTCMilliseconds());}
export function validatePaid(order,{amount,currency,mode,reference}){if(!Number.isSafeInteger(amount)||amount!==order.amount||currency!=='USD'||mode!==order.mode||reference!==order.id)throw new DomainError(409,'Payment details do not match the authorized order');}
export function paidInvoicePeriod(start,end,cycle){if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<=0||end<=start)throw new DomainError(409,'Invalid subscription period');const days=(end-start)/86400;if(cycle==='monthly'&&(days<27||days>32)||cycle==='annual'&&(days<364||days>367))throw new DomainError(409,'Unexpected subscription period');return{start:start*1000,end:end*1000};}
export function safeCheckoutUrl(provider,value,mode){const hosts={stripe:['checkout.stripe.com'],paystack:['checkout.paystack.com'],flutterwave:['checkout.flutterwave.com']};
 if(mode==='test') hosts.flutterwave.push('checkout-v2.dev-flutterwave.com');
 try{const u=new URL(value);if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts[provider]?.includes(u.hostname)&&u.pathname.length>1)return u.href;}catch{}throw new DomainError(503,'The payment link could not be validated');}

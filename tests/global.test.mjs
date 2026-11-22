import{test}from'node:test';import assert from'node:assert/strict';
import locales from'../shared/locales.json'with{type:'json'};
import translations from'../shared/translations.json'with{type:'json'};
import regions from'../shared/regions.json'with{type:'json'};
import{supportedLocale,translate,direction}from'../shared/i18n-core.mjs';
import{validateRate,estimateUsd,RateCache}from'../services/fx-domain.mjs';
import{quote}from'../services/membership-domain.mjs';
test('26 languages have aligned core translations and deterministic English fallback',()=>{assert.equal(locales.length,26);for(const locale of locales.filter(l=>l.code!=='en')){assert.equal(translations[locale.code].length,translations.keys.length,locale.code);assert.ok(translations[locale.code].every(t=>typeof t==='string'&&t.length));}assert.equal(translate('  Sign in  ','fr'),'  Se connecter  ');assert.equal(translate('Untranslated words','yo'),'Untranslated words');assert.equal(translate('Discover','unknown'),'Discover');assert.equal(supportedLocale('yo-NG'),'yo');assert.equal(direction('ar'),'rtl');assert.equal(direction('ur'),'rtl');assert.equal(direction('fa'),'rtl');assert.equal(direction('ha'),'ltr');assert.ok(!locales.some(l=>l.code==='ig'));});
test('249 country and territory mappings include local currency defaults',()=>{assert.equal(regions.regions.length,249);assert.equal(new Set(regions.regions.map(r=>r.code)).size,249);for(const r of regions.regions){assert.match(r.code,/^[A-Z]{2}$/);assert.match(r.currency,/^[A-Z]{3}$/);}for(const[code,currency]of[['NG','NGN'],['DE','EUR'],['JP','JPY'],['KR','KRW'],['IN','INR'],['US','USD'],['FR','EUR']])assert.equal(regions.regions.find(r=>r.code===code).currency,currency);});
test('checkout is always USD regardless of display country',()=>{for(const country of['NG','DE','JP','IN','SA','US']){const q=quote({plan:'plus',cycle:'monthly',country});assert.equal(q.currency,'USD');assert.equal(q.amount,999);assert.equal(q.displayCountry,country);}assert.throws(()=>quote({plan:'plus',cycle:'monthly',currency:'NGN',country:'NG'}),{status:400});assert.throws(()=>quote({plan:'plus',cycle:'monthly',country:'XX'}),{status:400});});
const now=Date.parse('2026-10-31T12:00:00Z');
test('FX rejects invalid, future, stale and mismatched rates; estimates preserve USD cents',()=>{const good={base:'USD',quote:'NGN',rate:1500,date:'2026-10-30'};const rate=validateRate(good,'NGN',now);assert.equal(estimateUsd(999,rate).amount,14985);assert.equal(estimateUsd(999,rate).usdAmountMinor,999);for(const altered of[{rate:-1},{rate:NaN},{quote:'EUR'},{base:'EUR'},{date:'2026-09-01'},{date:'2026-11-15'},{date:'2026-02-31'}])assert.throws(()=>validateRate({...good,...altered},'NGN',now));});
test('FX requests coalesce, cache and fall back without fabricated rates',async()=>{const values=new Map();let calls=0,clock=now,fail=false;const cache=new RateCache({load:k=>values.get(k),save:(k,v)=>values.set(k,v),clock:()=>clock,pull:async currency=>{calls++;await new Promise(r=>setTimeout(r,5));if(fail)throw new Error('offline');return{base:'USD',quote:currency,rate:1400,date:'2026-10-30'};}});await Promise.all([cache.get('NGN'),cache.get('NGN')]);assert.equal(calls,1);await cache.get('NGN');assert.equal(calls,1);clock+=3600001;fail=true;const stale=await cache.get('NGN');assert.equal(stale.status,'cached');assert.equal(stale.stale,true);assert.equal(stale.rate,1400);assert.equal((await cache.get('EUR')).rate,null);assert.equal((await cache.get('USD')).rate,1);clock+=8*86400000;assert.equal((await cache.get('NGN')).status,'unavailable');});
test('display rates reject poisoned currency and future cache entries',async()=>{
 const entries=new Map([
  ['NGN',{base:'USD',currency:'EUR',rate:500,date:'2026-10-30',fetchedAt:new Date(now).toISOString()}],
  ['JPY',{base:'USD',currency:'JPY',rate:150,date:'2026-10-30',fetchedAt:new Date(now+60000).toISOString()}],
 ]);
 const cache=new RateCache({load:key=>entries.get(key),save(){},clock:()=>now,pull:async()=>{throw Error('offline');}});
 assert.equal((await cache.get('NGN')).rate,null);
 assert.equal((await cache.get('JPY')).rate,null);
 for(const locale of locales){assert.equal(direction(locale.code),locale.dir);assert.equal(translate('Search the help center',locale.code),'Search the help center');}
});

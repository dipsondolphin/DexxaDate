import {exportParticipant} from './export-participant.mjs';
import {domainErasure} from './erasure-domain.mjs';
import {internalPrivacyExport} from './privacy-export.mjs';
import{DatabaseSync}from'node:sqlite';import{randomUUID}from'node:crypto';
import{serve,actor,json}from'./runtime.mjs';import{DomainError}from'./domain.mjs';import{catalog,planFor,quote,usageWindow}from'./membership-domain.mjs';
import {estimateUsd} from './fx-domain.mjs';
import {billingService} from './billing.mjs';
import {cutoverMode,platformFinancial,financialCall,initializeFinancialMode} from './financial-cutover.mjs';
import {savedSearches} from './saved-searches.mjs';
const db=new DatabaseSync(process.env.DB_PATH||'membership.sqlite');
await initializeFinancialMode(db);
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS memberships(account TEXT PRIMARY KEY,plan TEXT NOT NULL,status TEXT NOT NULL,expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS daily_usage(account TEXT NOT NULL,feature TEXT NOT NULL,day TEXT NOT NULL,reference TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(account,feature,day,reference));
CREATE INDEX IF NOT EXISTS discovery_receipt ON daily_usage(account,reference) WHERE feature='discovery';
CREATE TABLE IF NOT EXISTS checkout_intents(id TEXT PRIMARY KEY,account TEXT NOT NULL,plan TEXT NOT NULL,currency TEXT NOT NULL,cycle TEXT NOT NULL,amount INTEGER NOT NULL,provider TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL);`);
const intentColumns=db.prepare('PRAGMA table_info(checkout_intents)').all().map(c=>c.name);
for(const[column,type]of[['display_country','TEXT'],['rate_snapshot','TEXT'],['expires_at','TEXT']])if(!intentColumns.includes(column))db.exec(`ALTER TABLE checkout_intents ADD COLUMN ${column} ${type}`);
async function membershipAccess(account,now=Date.now()){
 const local=db.prepare('SELECT * FROM memberships WHERE account=?').get(account);
 const fallback=planFor(local,now);
 if(!platformFinancial)return {plan:fallback,paidThrough:fallback.id==='free'?null:local.expires_at};
 const value=await financialCall('membership-service','membership','cutover-membership',account);
 const selected=catalog.plans.find(plan=>plan.id===value.plan);
 if(!selected||typeof value.legacy!=='boolean'||selected.id!=='free'&&!Number.isFinite(Date.parse(value.paidThrough)))throw new DomainError(503,'Membership status is unavailable.');
 if(selected.id==='free'||Date.parse(value.paidThrough)<=now||value.legacy&&fallback.id!==selected.id)return {plan:catalog.plans[0],paidThrough:null};
 // Legacy financial reviews may revoke or shorten the carried paid period.
 const through=value.legacy?Math.min(Date.parse(value.paidThrough),Date.parse(local.expires_at)):Date.parse(value.paidThrough);
 return {plan:selected,paidThrough:new Date(through).toISOString()};
}
const plan=async(account,now)=>(await membershipAccess(account,now)).plan;
function used(account,feature,day){return db.prepare('SELECT count(*) AS n FROM daily_usage WHERE account=? AND feature=? AND day=?').get(account,feature,day).n;}
async function consume(account,feature,references){
 const chosen=await plan(account);
 db.exec('BEGIN IMMEDIATE');try{
  const now=Date.now(),{day,resetsAt}=usageWindow(now);
  const limit=feature==='interest'?chosen.limits.dailyInterests:chosen.limits.dailyProfiles;
  const known=db.prepare('SELECT 1 FROM daily_usage WHERE account=? AND feature=? AND day=? AND reference=?');
  const record=db.prepare('INSERT INTO daily_usage VALUES(?,?,?,?,?)');
  const createdAt=new Date(now).toISOString();
  let count=used(account,feature,day);const allowed=[];
  for(const reference of references){
   if(known.get(account,feature,day,reference)){allowed.push(reference);continue;}
   if(count>=limit)continue;
   record.run(account,feature,day,reference,createdAt);count++;allowed.push(reference);
  }
  db.exec('COMMIT');return{allowed,remaining:Math.max(0,limit-count),limit,plan:chosen.id,resetsAt};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
const billing=billingService(db);
const handleSavedSearches=savedSearches(db,plan);
function billingPortal(){
 if(!platformFinancial||!process.env.CORE_BILLING_PORTAL_URL)return null;
 try{
  const url=new URL(process.env.CORE_BILLING_PORTAL_URL);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return null;
  url.searchParams.set('view','membership');
  return url.href;
 }catch{return null;}
}
function billingStatus(){
 const c=billing.capabilities();
 if(cutoverMode!=='legacy')return {checkoutEnabled:false,billingMode:'off',checkoutCountries:[],checkoutProviders:[],billingPortalUrl:billingPortal(),pricingStatus:billingPortal()?'Open secure membership checkout to see available plans.':'Membership checkout is temporarily unavailable.'};
 return{checkoutEnabled:c.checkoutEnabled,billingMode:c.mode,checkoutCountries:c.checkoutEnabled?c.countries:[],
  checkoutProviders:c.providers.filter(provider=>provider.available).map(provider=>provider.id),
  pricingStatus:c.checkoutEnabled?(c.mode==='test'?'Test checkout is available. Test purchases do not create paid access.':'USD purchases are available for connected providers in enabled countries. Only implemented benefits are included.'):catalog.pricingStatus};
}
const handleExport=exportParticipant(db,'membership');
const handleErasure=domainErasure(db,'membership',{beforeErase:billing.beforeErase});
serve(Number(process.env.PORT||4105),async(req,url)=>{
 if(req.method==='GET'&&url.pathname==='/catalog')return{...catalog,...billingStatus()};
 const webhook=url.pathname.match(/^\/billing\/webhooks\/(stripe|paystack|flutterwave)$/);
 if(webhook&&req.method==='POST')return billing.webhook(req,webhook[1]);
 const a=actor(req);
 if(url.pathname==='/saved-searches'||url.pathname.startsWith('/saved-searches/'))return handleSavedSearches(req,url,a);
 if(req.method==='POST'&&url.pathname==='/internal/discovery-receipt'){
  if(a.scope!=='discovery-receipt'||a.sub!=='profile-service'||typeof a.account!=='string')throw new DomainError(403,'Scoped profile service required.');
  const {subject}=await json(req);
  if(typeof subject!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(subject))throw new DomainError(400,'Invalid profile reference.');
  return{discovered:Boolean(db.prepare("SELECT 1 FROM daily_usage WHERE account=? AND feature='discovery' AND reference=? LIMIT 1").get(a.account,subject))};
 }
 if(url.pathname.startsWith('/internal/billing/'))return billing.internal(req,url,a);
 if(url.pathname==='/billing'||url.pathname.startsWith('/billing/')){
  if(cutoverMode!=='legacy'&&req.method==='POST'&&/^\/billing\/orders(?:\/[^/]+\/continue)?$/.test(url.pathname))throw new DomainError(503,'Membership checkout is temporarily unavailable here.');
  return billing.route(req,url,a);
 }
 if(url.pathname.startsWith('/internal/privacy-export/'))return handleExport(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-erasure/'))return handleErasure(req,url,a);
 if(req.method==='GET'&&url.pathname==='/internal/privacy-export')return internalPrivacyExport(db,'membership',a);
 if(req.method==='GET'&&url.pathname==='/me'){
  const now=Date.now(),{plan:p,paidThrough}=await membershipAccess(a.sub,now),{day}=usageWindow(now);
  return{plan:p.id,name:p.name,paidThrough,limits:p.limits,advancedFilters:p.advancedFilters,
   used:{dailyInterests:used(a.sub,'interest',day),dailyProfiles:used(a.sub,'discovery',day)},...billingStatus()};
 }
 if(req.method==='GET'&&url.pathname==='/internal/entitlements'){if(!['gateway','relationships'].includes(a.scope)||typeof a.account!=='string')throw new DomainError(403,'Service authorization required');return plan(a.account);}
 if(req.method==='POST'&&url.pathname==='/internal/consume'){
  if(!['gateway','relationships'].includes(a.scope)||typeof a.account!=='string')throw new DomainError(403,'Service authorization required');const b=await json(req);
  if(!['interest','discovery'].includes(b.feature)||!Array.isArray(b.references)||b.references.length>100||b.references.some(r=>typeof r!=='string'||!r||r.length>200))throw new DomainError(400,'Invalid usage references');
  if((b.feature==='interest'&&a.scope!=='relationships')||(b.feature==='discovery'&&a.scope!=='gateway'))throw new DomainError(403,'Feature scope mismatch');
  return consume(a.account,b.feature,[...new Set(b.references)]);
 }
 if(req.method==='POST'&&url.pathname==='/checkout-intents'){
  if(cutoverMode!=='legacy')throw new DomainError(503,'Membership checkout is temporarily unavailable here.');
  const b=await json(req);const price=quote(b);if(!['paystack','flutterwave','stripe'].includes(b.provider))throw new DomainError(400,'Choose an approved payment provider');
  const recent=db.prepare('SELECT count(*) AS n FROM checkout_intents WHERE account=? AND created_at>?').get(a.sub,new Date(Date.now()-3600000).toISOString()).n;
  if(recent>=10)throw new DomainError(429,'Checkout preview limit reached');
  let localEstimate=null;
  try{const response=await fetch(`${process.env.GLOBAL_URL||'http://127.0.0.1:4106'}/rates?currency=${price.displayCurrency}`,{signal:AbortSignal.timeout(2200)});if(response.ok){const rate=await response.json();if(rate.base==='USD'&&rate.currency===price.displayCurrency&&rate.rate>0)localEstimate=estimateUsd(price.amount,rate);}}catch{}
  const c=billing.capabilities(),providerReady=c.providers.some(p=>p.id===b.provider&&p.available),countryReady=c.countries.includes(price.displayCountry);
  const available=providerReady&&countryReady,status=available?'quote_ready':providerReady?'country_unavailable':'provider_not_connected';
  const id=randomUUID(),expiresAt=new Date(Date.now()+15*60000).toISOString();
  db.prepare('INSERT INTO checkout_intents(id,account,plan,currency,cycle,amount,provider,status,created_at,display_country,rate_snapshot,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,a.sub,price.plan,'USD',price.cycle,price.amount,b.provider,status,new Date().toISOString(),price.displayCountry,JSON.stringify(localEstimate),expiresAt);
  return{id,...price,localEstimate,expiresAt,provider:b.provider,status,checkoutAvailable:available,entitlementsGranted:false,
   message:available?'USD quote prepared. Review the price and renewal terms before opening secure checkout. No payment has been taken.':
    providerReady?'Checkout is unavailable in the selected country. This quote is for comparison only.':'The selected provider is unavailable. This quote is for comparison only.'};
 }
 throw new DomainError(404,'Not found');
});

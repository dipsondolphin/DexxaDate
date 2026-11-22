import{DomainError}from'./domain.mjs';
export function validateRate(value,currency,now=Date.now()){
 const date=value?.date;
 if(value?.base!=='USD'||value?.quote!==currency||typeof value.rate!=='number'||!Number.isFinite(value.rate)||value.rate<=0||value.rate>1e12||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new DomainError(503,'Invalid exchange-rate response');
 const timestamp=Date.parse(date+'T00:00:00Z');
 if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString().slice(0,10)!==date||timestamp>now+86400000||now-timestamp>7*86400000)throw new DomainError(503,'Exchange-rate date is unavailable or too old');
 return{base:'USD',currency,rate:value.rate,date,source:'Frankfurter',sourceUrl:'https://frankfurter.dev/',fetchedAt:new Date(now).toISOString(),stale:now-timestamp>3*86400000,status:'available'};
}
export function estimateUsd(amountMinor,rate){
 if(!Number.isSafeInteger(amountMinor)||amountMinor<0||!rate||!Number.isFinite(rate.rate)||rate.rate<=0)throw new DomainError(400,'Invalid conversion input');
 return{...rate,amount:amountMinor/100*rate.rate,usdAmountMinor:amountMinor,estimateOnly:true};
}
export class RateCache{
 constructor({load,save,pull,clock=Date.now}){this.load=load;this.save=save;this.pull=pull;this.clock=clock;this.pending=new Map();this.failedAt=new Map();}
 async get(currency){
  const now=this.clock();if(currency==='USD')return{base:'USD',currency:'USD',rate:1,date:new Date(now).toISOString().slice(0,10),fetchedAt:new Date(now).toISOString(),source:'USD identity',sourceUrl:null,stale:false,status:'identity'};
  const cached=this.load(currency);
  const cachedAt=Date.parse(cached?.fetchedAt);
  const cachedDay=Date.parse(cached?.date+'T00:00:00Z');
  const validCached=()=>cached?.currency===currency&&cached.base==='USD'&&Number.isFinite(cached.rate)&&cached.rate>0&&
   Number.isFinite(cachedAt)&&cachedAt<=this.clock()&&cachedDay<=this.clock()+86400000&&this.clock()-cachedDay<=7*86400000;
  if(validCached()&&now-cachedAt<3600000)return{...cached,stale:cached.stale||now-cachedDay>3*86400000};
  const fallback=()=>validCached()?{...cached,stale:true,status:'cached'}:{base:'USD',currency,rate:null,date:null,fetchedAt:null,source:'Frankfurter',sourceUrl:'https://frankfurter.dev/',stale:false,status:'unavailable'};
  if(this.failedAt.has(currency)&&now-this.failedAt.get(currency)<60000)return fallback();
  if(this.pending.has(currency))return this.pending.get(currency);
  const request=Promise.resolve().then(async()=>{try{const rate=validateRate(await this.pull(currency),currency,this.clock());this.save(currency,rate);this.failedAt.delete(currency);return rate;}catch{this.failedAt.set(currency,this.clock());return fallback();}}).finally(()=>this.pending.delete(currency));
  this.pending.set(currency,request);return request;
 }
}

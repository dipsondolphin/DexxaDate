import catalog from '../shared/membership-catalog.json' with{type:'json'};
import regionData from '../shared/regions.json' with{type:'json'};
import{DomainError}from'./domain.mjs';
export {catalog};
export function usageWindow(now = Date.now()) {
 const day = new Date(now).toISOString().slice(0,10);
 return {day,resetsAt:new Date(Date.parse(day+'T00:00:00.000Z')+86400000).toISOString()};
}
export function planFor(row,now=Date.now()){
 if(!row||row.status!=='active'||!Number.isFinite(Date.parse(row.expires_at))||Date.parse(row.expires_at)<=now)return catalog.plans[0];
 return catalog.plans.find(p=>p.id===row.plan)||catalog.plans[0];
}
export function quote({plan,currency='USD',cycle,country='NG'}){
 const chosen=catalog.plans.find(p=>p.id===plan&&p.id!=='free');
 const region=regionData.regions.find(r=>r.code===country);
 if(!chosen||currency!=='USD'||!region||!['monthly','annual'].includes(cycle))throw new DomainError(400,'Choose a paid plan, valid display country, USD checkout and billing period');
 return{plan:chosen.id,currency:'USD',cycle,amount:cycle==='annual'?chosen.monthly.USD*9:chosen.monthly.USD,discountPercent:cycle==='annual'?25:0,displayCountry:region.code,displayCurrency:region.currency};
}

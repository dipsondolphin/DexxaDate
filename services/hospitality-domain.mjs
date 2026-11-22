import{DomainError,validateText}from'./domain.mjs';import catalog from'../shared/hospitality-catalog.json'with{type:'json'};import regions from'../shared/regions.json'with{type:'json'};
export{catalog};
export function validateVenue(body){
 const name=validateText(body.name,100),city=validateText(body.city,80),description=validateText(body.description,1500);
 if(!regions.regions.some(r=>r.code===body.country)||!catalog.categories.some(c=>c.id===body.category))throw new DomainError(400,'Choose a valid country and venue category');
 if(!Number.isSafeInteger(body.priceUsd)||body.priceUsd<0||body.priceUsd>10000000)throw new DomainError(400,'Use a valid per-person USD price in cents');
 if(!Array.isArray(body.amenities)||body.amenities.length>12||body.amenities.some(v=>typeof v!=='string'||v.length>60))throw new DomainError(400,'Choose up to 12 amenities');
 return{name,city,country:body.country,category:body.category,description,priceUsd:body.priceUsd,amenities:body.amenities.map(v=>v.trim()).filter(Boolean)};
}
export function validateSlot(body,now=Date.now()){
 const start=Date.parse(body.startsAt),end=Date.parse(body.endsAt);
 if(!Number.isFinite(start)||!Number.isFinite(end)||start<=now||end-start<15*60000||end-start>72*3600000)throw new DomainError(400,'Choose a future time slot lasting 15 minutes to 72 hours');
 if(!Number.isInteger(body.capacity)||body.capacity<2||body.capacity>1000)throw new DomainError(400,'Capacity must be between 2 and 1,000 guests');
 return{startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString(),capacity:body.capacity};
}
export function partnerQuote(body){const plan=catalog.plans.find(p=>p.id===body.plan);if(!plan||!['monthly','annual'].includes(body.cycle)||!['stripe','paystack','flutterwave'].includes(body.provider))throw new DomainError(400,'Choose a partner plan, billing period and approved provider');return{plan:plan.id,currency:'USD',cycle:body.cycle,amount:plan.monthlyUsd*(body.cycle==='annual'?9:1),provider:body.provider};}

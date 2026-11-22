import {exportParticipant} from './export-participant.mjs';
import {domainErasure} from './erasure-domain.mjs';
import {internalPrivacyExport} from './privacy-export.mjs';
import {listingReview} from './hospitality-review.mjs';
import {reservationInventory} from './reservation-inventory.mjs';
import {venueEvents} from './venue-events.mjs';
import{DatabaseSync}from'node:sqlite';import{randomUUID}from'node:crypto';import{serve,json,actor}from'./runtime.mjs';import{DomainError,validateText}from'./domain.mjs';import{catalog,validateVenue,validateSlot,partnerQuote}from'./hospitality-domain.mjs';
const db=new DatabaseSync(process.env.DB_PATH||'hospitality.sqlite');
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS partner_applications(account TEXT PRIMARY KEY,business_name TEXT NOT NULL,email TEXT NOT NULL,country TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending_review',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS venues(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,city TEXT NOT NULL,country TEXT NOT NULL,category TEXT NOT NULL,description TEXT NOT NULL,amenities TEXT NOT NULL,price_usd INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'draft',demo INTEGER NOT NULL DEFAULT 0,featured INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS venues_city ON venues(status,country,city,category);
CREATE TABLE IF NOT EXISTS availability(id TEXT PRIMARY KEY,venue_id TEXT NOT NULL,starts_at TEXT NOT NULL,ends_at TEXT NOT NULL,capacity INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS availability_venue ON availability(venue_id,starts_at);
CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,account TEXT NOT NULL,venue_id TEXT NOT NULL,slot_id TEXT NOT NULL,guests INTEGER NOT NULL,amount_usd INTEGER NOT NULL,status TEXT NOT NULL,idempotency_key TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(account,idempotency_key));
CREATE INDEX IF NOT EXISTS bookings_inventory ON bookings(slot_id,status);
CREATE TABLE IF NOT EXISTS partner_quotes(id TEXT PRIMARY KEY,account TEXT NOT NULL,plan TEXT NOT NULL,cycle TEXT NOT NULL,amount_usd INTEGER NOT NULL,provider TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL);`);
function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
function venue(row){if(!row)return null;return{id:row.id,name:row.name,city:row.city,country:row.country,category:row.category,description:row.description,amenities:JSON.parse(row.amenities),priceUsd:row.price_usd,status:row.status,demo:Boolean(row.demo),featured:Boolean(row.featured)};}
function owned(id,account){const row=db.prepare('SELECT * FROM venues WHERE id=? AND owner=?').get(id,account);if(!row)throw new DomainError(404,'Venue not found');return row;}
const review=listingReview(db,{transaction,owned,venue});
const publicListing=`v.status='published' AND (v.demo=1 OR EXISTS(
 SELECT 1 FROM venue_review_state s WHERE s.venue_id=v.id AND s.owner=v.owner AND s.approved=1
))`;
function reservation(row){if(!row)return null;const place=db.prepare('SELECT name,city,country,demo FROM venues WHERE id=?').get(row.venue_id),slot=db.prepare('SELECT starts_at,ends_at FROM availability WHERE id=?').get(row.slot_id);return{id:row.id,venueId:row.venue_id,venueName:place?.name,city:place?.city,country:place?.country,startsAt:slot?.starts_at,endsAt:slot?.ends_at,guests:row.guests,amountUsd:row.amount_usd,currency:'USD',status:row.status,demo:Boolean(place?.demo),createdAt:row.created_at};}
// Fictional seed inventory is visibly labelled throughout the client and API.
const examples=[
 ['demo-lantern','The Lantern Table','Lagos','NG','restaurant','A fictional candlelit dining room with quiet corners for conversation.',['Quiet setting','Vegetarian options','Accessible entrance'],2500],
 ['demo-palm','Palm & Ember Lounge','Abuja','NG','lounge','A fictional lounge for relaxed conversation, small plates and acoustic evenings.',['Soft music','Outdoor seating','Alcohol-free options'],1800],
 ['demo-harbour','Harbour House Hotel','Accra','GH','hotel','A fictional boutique-hotel afternoon tea experience for two. This is not a real room reservation.',['Afternoon tea','Garden seating','Accessible entrance'],4000],
 ['demo-sunday','The Sunday Café','London','GB','cafe','A fictional neighbourhood café for easy first meetings and slow weekend brunch.',['Brunch','Plant-based options','Public meeting space'],1500],
 ['demo-coastal','Coastal Escape Retreat','Cape Town','ZA','holiday','A fictional two-day shared retreat package. No travel or accommodation is actually booked.',['Nature walks','Couples activities','Meals included'],15000],
 ['demo-rooftop','City Lights Rooftop','Dubai','AE','bar','A fictional rooftop setting with sunset tables, mocktails and small plates.',['Rooftop','Alcohol-free options','City views'],3500],
 ['demo-cooking','Shared Table Studio','Paris','FR','activity','A fictional small-group cooking experience built around making something together.',['Cooking class','Small groups','Dietary requests'],5500],
 ['demo-garden','Garden City Walks','Nairobi','KE','travel','A fictional guided city-and-garden experience for curious couples.',['Guided walk','Daytime experience','Small groups'],3000]
];
for(const[id,name,city,country,category,description,amenities,price]of examples)db.prepare("INSERT OR IGNORE INTO venues VALUES(?,?,?,?,?,?,?,?,?,'published',1,?)").run(id,'demo-partner',name,city,country,category,description,JSON.stringify(amenities),price,id==='demo-lantern'?1:0);
// Keep a short future schedule available without changing existing reservations.
for(const[id,,,,category]of examples){for(let day=1;day<=7;day++){const start=new Date();start.setUTCDate(start.getUTCDate()+day);start.setUTCHours(17,0,0,0);const key=id+'-'+start.toISOString().slice(0,10);if(!db.prepare('SELECT 1 FROM availability WHERE id=?').get(key)){const end=new Date(start.getTime()+(category==='holiday'?48:2)*3600000);db.prepare('INSERT INTO availability VALUES(?,?,?,?,?)').run(key,id,start.toISOString(),end.toISOString(),8);}}}
const inventory=reservationInventory(db,{transaction,owned,review,publicListing,reservation});
const events=venueEvents(db,{transaction,owned,publicListing});
const handleExport=exportParticipant(db,'hospitality');
const handleErasure=domainErasure(db,'hospitality');
serve(Number(process.env.PORT||4107),async(req,url)=>{
 if(req.method==='GET'&&url.pathname==='/catalog')return {...catalog,realBookingsEnabled:inventory.enabled};
 if(req.method==='GET'&&url.pathname==='/venues'){
  const city=(url.searchParams.get('city')||'').trim(),category=url.searchParams.get('category')||'',country=url.searchParams.get('country')||'';
  if(city.length>80||category&&!catalog.categories.some(c=>c.id===category))throw new DomainError(400,'Invalid venue filter');
  return db.prepare(`SELECT v.* FROM venues v WHERE ${publicListing} AND (?='' OR lower(city)=lower(?)) AND (?='' OR category=?) AND (?='' OR country=?) ORDER BY featured DESC,name LIMIT 100`).all(city,city,category,category,country,country).map(venue);
 }
 const availability=url.pathname.match(/^\/venues\/([^/]+)\/availability$/);
 if(req.method==='GET'&&availability){
  const row=db.prepare(`SELECT v.* FROM venues v WHERE v.id=? AND ${publicListing}`).get(availability[1]);
  if(!row)throw new DomainError(404,'Venue not found');
  const date=url.searchParams.get('date');
  if(date&&!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new DomainError(400,'Use a YYYY-MM-DD date');
  const slots=inventory.availability(row,date||null);
  return{venue:venue(row),realBookingAvailable:!row.demo&&inventory.enabled&&slots.some(slot=>slot.available>=2),slots};
 }
 const a=actor(req);
 if(url.pathname==='/events'||url.pathname.startsWith('/events/')||/^\/partners\/venues\/[^/]+\/events(?:\/[^/]+)?$/.test(url.pathname))return events(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-export/'))return handleExport(req,url,a);
 if(url.pathname.startsWith('/internal/privacy-erasure/'))return handleErasure(req,url,a);
 if(req.method==='GET'&&url.pathname==='/internal/privacy-export')return internalPrivacyExport(db,'hospitality',a);
 const staffReview=url.pathname.match(/^\/staff\/venues(?:\/([a-f0-9-]{36}))?$/);
 if(staffReview)return review.staffRoute(req,url,a,staffReview[1]);
 const partnerReview=url.pathname.match(/^\/partners\/venues\/([a-f0-9-]{36})\/review$/);
 if(partnerReview)return review.partnerRoute(req,a,partnerReview[1]);
 if(req.method==='GET'&&url.pathname==='/bookings')return db.prepare('SELECT * FROM bookings WHERE account=? ORDER BY created_at DESC LIMIT 100').all(a.sub).map(reservation);
 if(req.method==='POST'&&url.pathname==='/bookings')return inventory.reserve(req,a.sub);
 const cancel=url.pathname.match(/^\/bookings\/([^/]+)\/cancel$/);
 if(req.method==='POST'&&cancel)return inventory.cancel(req,a.sub,cancel[1]);
 if(req.method==='GET'&&url.pathname==='/partners/me')return{application:db.prepare('SELECT business_name,email,country,status,created_at FROM partner_applications WHERE account=?').get(a.sub)||null,venues:db.prepare('SELECT * FROM venues WHERE owner=? AND status<>\'removed\' ORDER BY name LIMIT 100').all(a.sub).map(review.view),quotes:db.prepare('SELECT id,plan,cycle,amount_usd,provider,status,created_at FROM partner_quotes WHERE account=? ORDER BY created_at DESC LIMIT 20').all(a.sub),realBookingsEnabled:inventory.enabled};
 if(req.method==='POST'&&url.pathname==='/partners/application'){const b=await json(req),name=validateText(b.businessName,100);if(typeof b.email!=='string'||b.email.length>254||!/^\S+@\S+\.\S+$/.test(b.email))throw new DomainError(400,'Use a valid business email');validateVenue({name,city:'Application',country:b.country,category:'restaurant',description:'Business application',priceUsd:0,amenities:[]});db.prepare('INSERT INTO partner_applications(account,business_name,email,country,created_at) VALUES(?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET business_name=excluded.business_name,email=excluded.email,country=excluded.country').run(a.sub,name,b.email.trim(),b.country,new Date().toISOString());return{status:'pending_review',published:false,message:'Application saved privately. You can submit a venue listing for review.'};}
 if(req.method==='POST'&&url.pathname==='/partners/checkout-intents'){const b=await json(req),price=partnerQuote(b),id=randomUUID();const count=db.prepare('SELECT count(*) AS n FROM partner_quotes WHERE account=? AND created_at>?').get(a.sub,new Date(Date.now()-3600000).toISOString()).n;if(count>=10)throw new DomainError(429,'Quote limit reached');db.prepare("INSERT INTO partner_quotes VALUES(?,?,?,?,?,?,'provider_not_connected',?)").run(id,a.sub,price.plan,price.cycle,price.amount,price.provider,new Date().toISOString());return{id,...price,status:'provider_not_connected',activated:false,message:'USD partner quote prepared. No payment was taken, no subscription was activated and no listing was published.'};}
 if(req.method==='POST'&&url.pathname==='/partners/venues'){
  const v=validateVenue(await json(req)),id=randomUUID();
  return transaction(()=>{
   if(!db.prepare('SELECT 1 FROM partner_applications WHERE account=?').get(a.sub))throw new DomainError(403,'Submit a partner application first');
   if(db.prepare('SELECT count(*) AS n FROM venues WHERE owner=?').get(a.sub).n>=3)throw new DomainError(403,'This pilot allows up to three venue listings.');
   db.prepare("INSERT INTO venues(id,owner,name,city,country,category,description,amenities,price_usd) VALUES(?,?,?,?,?,?,?,?,?)").run(id,a.sub,v.name,v.city,v.country,v.category,v.description,JSON.stringify(v.amenities),v.priceUsd);
   return review.view(owned(id,a.sub));
  });
 }
 const edit=url.pathname.match(/^\/partners\/venues\/([^/]+)$/);
 if(req.method==='PUT'&&edit){
  const body=await json(req),v=validateVenue(body);
  return transaction(()=>{
   const row=owned(edit[1],a.sub);
   return review.updateDraft(row,body.version,a,()=>db.prepare('UPDATE venues SET name=?,city=?,country=?,category=?,description=?,amenities=?,price_usd=? WHERE id=? AND owner=?').run(v.name,v.city,v.country,v.category,v.description,JSON.stringify(v.amenities),v.priceUsd,row.id,a.sub));
  });
 }
 const partnerBookings=url.pathname.match(/^\/partners\/venues\/([a-f0-9-]{36})\/bookings$/);
 if(partnerBookings&&req.method==='GET')return inventory.partnerBookings(a.sub,partnerBookings[1]);
 const slotControl=url.pathname.match(/^\/partners\/venues\/([a-f0-9-]{36})\/slots\/([a-f0-9-]{36})$/);
 if(slotControl&&req.method==='PATCH')return inventory.toggle(req,a.sub,slotControl[1],slotControl[2]);
 const slots=url.pathname.match(/^\/partners\/venues\/([^/]+)\/slots$/);
 if(slots){owned(slots[1],a.sub);if(req.method==='GET')return inventory.partnerSlots(owned(slots[1],a.sub));if(req.method==='POST'){const s=validateSlot(await json(req));return transaction(()=>{if(db.prepare('SELECT 1 FROM availability WHERE venue_id=? AND starts_at<? AND ends_at>?').get(slots[1],s.endsAt,s.startsAt))throw new DomainError(409,'Availability slots must not overlap');const id=randomUUID();db.prepare('INSERT INTO availability VALUES(?,?,?,?,?)').run(id,slots[1],s.startsAt,s.endsAt,s.capacity);return{id,...s};});}}
 throw new DomainError(404,'Not found');
});

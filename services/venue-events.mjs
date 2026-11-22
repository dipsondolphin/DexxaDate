import {randomUUID} from 'node:crypto';
import {DomainError, validateText} from './domain.mjs';
import {checkAccountSession, json} from './runtime.mjs';

export function venueEvents(db,{transaction, owned, publicListing}) {
  const enabled=process.env.HOSPITALITY_EVENTS_MODE==='partner';
  db.exec(`
    CREATE TABLE IF NOT EXISTS venue_events(
      id TEXT PRIMARY KEY,venue_id TEXT NOT NULL,owner TEXT NOT NULL,
      title TEXT NOT NULL,description TEXT NOT NULL,starts_at TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK(capacity BETWEEN 2 AND 100),cancelled INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS venue_events_start ON venue_events(starts_at,id);
    CREATE INDEX IF NOT EXISTS venue_events_owner ON venue_events(owner);
    CREATE TABLE IF NOT EXISTS venue_event_registrations(
      event_id TEXT NOT NULL,account TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(event_id,account)
    );
    CREATE INDEX IF NOT EXISTS venue_event_registrations_account ON venue_event_registrations(account);
    CREATE TRIGGER IF NOT EXISTS cancel_events_when_listing_unpublished AFTER UPDATE OF status ON venues
    WHEN OLD.status='published' AND NEW.status<>'published' BEGIN
      UPDATE venue_events SET cancelled=1 WHERE venue_id=OLD.id;
    END;
  `);
  const projection=`SELECT e.id,e.title,e.description,e.starts_at,e.capacity,e.cancelled,v.name AS venue_name,v.city,v.country,
    (SELECT count(*) FROM venue_event_registrations r WHERE r.event_id=e.id) AS registered
    FROM venue_events e JOIN venues v ON e.venue_id=v.id`;
  const published=`${projection} WHERE ${publicListing} AND e.cancelled=0 AND e.starts_at>?`;
  const memberEvent=db.prepare(published+' AND e.id=?');
  const myEvents=db.prepare(projection+' JOIN venue_event_registrations m ON m.event_id=e.id WHERE m.account=? ORDER BY e.starts_at DESC LIMIT 60');

  return async (req,url,actor) => {
    const route=url.pathname;
    if(actor.scope)throw new DomainError(403,'Member session required.');
    if(route==='/events/me'&&req.method==='GET')return {enabled,items:myEvents.all(actor.sub)};
    if(!enabled&&!(req.method==='DELETE'&&/^\/events\/[a-f0-9-]{36}\/registration$/.test(route)))throw new DomainError(503,'Partner events are currently unavailable.');
    if(route==='/events'&&req.method==='GET'){
      const city=(url.searchParams.get('city')||'').trim();
      if(city.length>80)throw new DomainError(400,'Choose a city of 80 characters or fewer.');
      return {items:db.prepare(published+" AND (?='' OR lower(v.city)=lower(?)) ORDER BY e.starts_at,e.id LIMIT 60").all(new Date().toISOString(),city,city)};
    }
    const registration=route.match(/^\/events\/([a-f0-9-]{36})\/registration$/);
    if(registration){
      if(req.method==='DELETE'){
        db.prepare('DELETE FROM venue_event_registrations WHERE event_id=? AND account=?').run(registration[1],actor.sub);
        return {registered:false};
      }
      if(req.method==='PUT'){
        const current=await checkAccountSession(req);
        if(!current.verified)throw new DomainError(403,'Identity verification is required to register for an event.');
        return transaction(()=>{
          const event=memberEvent.get(new Date().toISOString(),registration[1]);
          if(!event)throw new DomainError(404,'Event unavailable.');
          if(db.prepare('SELECT 1 FROM venue_event_registrations WHERE event_id=? AND account=?').get(event.id,actor.sub))return {registered:true};
          if(event.registered>=event.capacity)throw new DomainError(409,'This event is full.');
          db.prepare('INSERT INTO venue_event_registrations VALUES(?,?,?)').run(event.id,actor.sub,new Date().toISOString());
          return {registered:true};
        });
      }
    }
    const host=route.match(/^\/partners\/venues\/([a-f0-9-]{36})\/events(?:\/([a-f0-9-]{36}))?$/);
    if(host){
      const [,venueId,eventId]=host;
      owned(venueId,actor.sub);
      if(req.method==='GET'&&!eventId)return {items:db.prepare(projection+' WHERE e.venue_id=? ORDER BY e.starts_at DESC LIMIT 60').all(venueId)};
      if(req.method==='PATCH'&&eventId){
        const {cancel}=await json(req);
        if(cancel!==true)throw new DomainError(400,'Confirm that you want to cancel the event.');
        await checkAccountSession(req);
        if(!db.prepare('UPDATE venue_events SET cancelled=1 WHERE owner=? AND venue_id=? AND id=?').run(actor.sub,venueId,eventId).changes)throw new DomainError(404,'Event unavailable.');
        return {cancelled:true};
      }
      if(req.method==='POST'&&!eventId){
        const body=await json(req);
        const title=validateText(body.title,80),description=validateText(body.description,600);
        const starts=Date.parse(body.startsAt),now=Date.now(),capacity=body.capacity;
        if(!Number.isFinite(starts)||starts<=now||starts>now+90*86400000||
           !Number.isInteger(capacity)||capacity<2||capacity>100)throw new DomainError(400,'Choose a time within 90 days and capacity of 2–100.');
        await checkAccountSession(req);
        return transaction(()=>{
          const venue=owned(venueId,actor.sub);
          if(venue.demo||!db.prepare(`SELECT 1 FROM venues v WHERE v.id=? AND ${publicListing}`).get(venueId))throw new DomainError(409,'Publish the approved venue before creating an event.');
          if(db.prepare('SELECT count(*) AS n FROM venue_events WHERE venue_id=? AND cancelled=0 AND starts_at>?').get(venueId,new Date(now).toISOString()).n>=8)throw new DomainError(409,'This venue already has eight upcoming events.');
          const id=randomUUID();
          db.prepare('INSERT INTO venue_events(id,venue_id,owner,title,description,starts_at,capacity) VALUES(?,?,?,?,?,?,?)')
           .run(id,venueId,actor.sub,title,description,new Date(starts).toISOString(),capacity);
          return {id};
        });
      }
    }
    throw new DomainError(405,'Method not allowed.');
  };
}

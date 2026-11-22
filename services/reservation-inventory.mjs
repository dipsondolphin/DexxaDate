import {randomUUID} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {checkAccountSession, json} from './runtime.mjs';

export function reservationInventory(db, {transaction, owned, review, publicListing, reservation}) {
  db.exec(`CREATE TABLE IF NOT EXISTS bookable_slots(
    slot_id TEXT PRIMARY KEY, venue_id TEXT NOT NULL, owner TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS bookable_slots_owner ON bookable_slots(owner);
  CREATE INDEX IF NOT EXISTS bookable_slots_venue ON bookable_slots(venue_id);
  CREATE TRIGGER IF NOT EXISTS close_slots_when_listing_unpublished AFTER UPDATE OF status ON venues
  WHEN OLD.status='published' AND NEW.status<>'published' BEGIN
    DELETE FROM bookable_slots WHERE venue_id=OLD.id;
  END;`);
  const enabled = process.env.HOSPITALITY_BOOKING_MODE === 'partner';
  const venue = db.prepare(`SELECT v.* FROM venues v WHERE v.id=? AND ${publicListing}`);
  const getSlot = db.prepare('SELECT * FROM availability WHERE id=?');
  const enabledSlot = db.prepare('SELECT 1 FROM bookable_slots WHERE slot_id=? AND venue_id=?');
  const inventory = db.prepare(`
    SELECT a.*,COALESCE((SELECT sum(guests) FROM bookings b WHERE b.slot_id=a.id
       AND b.status IN ('demo_reserved','confirmed')),0) AS reserved,
       EXISTS(SELECT 1 FROM bookable_slots x WHERE x.slot_id=a.id AND x.venue_id=a.venue_id) AS bookable
    FROM availability a WHERE venue_id=? AND starts_at>? AND (? IS NULL OR substr(starts_at,1,10)=?)
    AND (?=0 OR EXISTS(SELECT 1 FROM bookable_slots x WHERE x.slot_id=a.id AND x.venue_id=a.venue_id))
    ORDER BY starts_at LIMIT 60`);
  const booking = db.prepare('SELECT * FROM bookings WHERE id=?');
  const activeGuests = db.prepare("SELECT COALESCE(sum(guests),0) AS n FROM bookings WHERE slot_id=? AND status IN ('demo_reserved','confirmed')");
  const view = (row, demo, priceUsd) => ({
    id: row.id, startsAt: row.starts_at, endsAt: row.ends_at, capacity: row.capacity,
    available: Math.max(0, row.capacity - row.reserved), priceUsd, demo,
  });
  return {
    enabled,
    availability(row, day) {
      const demo = Boolean(row.demo);
      return demo || enabled ? inventory.all(row.id,new Date().toISOString(),day,day,Number(!demo))
        .map(slot => view(slot,demo,row.price_usd)) : [];
    },
    partnerSlots(row) {
      return inventory.all(row.id,new Date().toISOString(),null,null,0)
        .map(slot => ({...view(slot,false,row.price_usd),bookable:Boolean(slot.bookable)}));
    },
    async toggle(req, account, venueId, slotId) {
      const {bookable} = await json(req);
      if (typeof bookable !== 'boolean') throw new DomainError(400,'Choose whether to open this slot for reservations.');
      await checkAccountSession(req);
      return transaction(() => {
        const row = owned(venueId,account);
        const slot = getSlot.get(slotId);
        if (!slot || slot.venue_id !== row.id || Date.parse(slot.starts_at) <= Date.now()) {
          throw new DomainError(404,'Future availability slot unavailable.');
        }
        if (bookable) {
          if (!enabled || row.demo || review.view(row).status !== 'published') {
            throw new DomainError(409,'Opening reservations requires an approved, published venue and enabled partner booking.');
          }
          db.prepare('INSERT OR IGNORE INTO bookable_slots VALUES(?,?,?)').run(slot.id,row.id,account);
        } else {
          db.prepare('DELETE FROM bookable_slots WHERE slot_id=? AND owner=?').run(slot.id,account);
        }
        return {bookable};
      });
    },
    async reserve(req, account) {
      const input = await json(req);
      const {slotId, idempotencyKey, guests} = input;
      if (typeof slotId !== 'string' || typeof idempotencyKey !== 'string' ||
          !/^[a-zA-Z0-9_-]{10,100}$/.test(idempotencyKey) || !Number.isInteger(guests) || guests < 2 || guests > 8) {
        throw new DomainError(400,'Choose an available time, 2–8 guests and a valid booking reference.');
      }
      await checkAccountSession(req);
      return transaction(() => {
        const prior = db.prepare('SELECT * FROM bookings WHERE account=? AND idempotency_key=?').get(account,idempotencyKey);
        if (prior) {
          if (prior.slot_id !== slotId || prior.guests !== guests) throw new DomainError(409,'This reference belongs to a different reservation.');
          return reservation(prior);
        }
        const slot = getSlot.get(slotId);
        if (!slot || Date.parse(slot.starts_at) <= Date.now()) throw new DomainError(409,'This time is no longer available.');
        const place = venue.get(slot.venue_id);
        if (!place) throw new DomainError(404,'Venue not found.');
        if (!place.demo) {
          if (!enabled || !enabledSlot.get(slot.id,place.id)) throw new DomainError(409,'The venue has not opened this time for reservations.');
          if (input.confirmPartner !== true || input.expectedPriceUsd !== place.price_usd) {
            throw new DomainError(409,'Review the current venue price and confirm the reservation.');
          }
          if (place.owner === account) throw new DomainError(403,'Use the partner dashboard to manage your own availability.');
        }
        if (activeGuests.get(slot.id).n + guests > slot.capacity) throw new DomainError(409,'This time no longer has enough availability.');
        const status = place.demo ? 'demo_reserved' : 'confirmed';
        const recent = db.prepare('SELECT count(*) AS n FROM bookings WHERE account=? AND status=? AND created_at>?')
          .get(account,status,new Date(Date.now()-86400000).toISOString()).n;
        if (recent >= 5) throw new DomainError(429,'Daily reservation limit reached.');
        const id = randomUUID();
        db.prepare('INSERT INTO bookings VALUES(?,?,?,?,?,?,?,?,?)').run(id,account,place.id,slot.id,guests,
          place.price_usd * guests,status,idempotencyKey,new Date().toISOString());
        return reservation(booking.get(id));
      });
    },
    async cancel(req, account, id) {
      await json(req);
      await checkAccountSession(req);
      return transaction(() => {
        const row = booking.get(id);
        if (!row || row.account !== account) throw new DomainError(404,'Booking not found.');
        if (row.status === 'cancelled') return reservation(row);
        if (!['demo_reserved','confirmed'].includes(row.status) || Date.parse(getSlot.get(row.slot_id)?.starts_at) <= Date.now()) {
          throw new DomainError(409,'This reservation can no longer be cancelled online.');
        }
        db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(id);
        return reservation({...row,status:'cancelled'});
      });
    },
    partnerBookings(account, id) {
      owned(id,account);
      return db.prepare(`SELECT b.id,b.guests,b.status,b.created_at,s.starts_at,s.ends_at FROM bookings b
        JOIN availability s ON s.id=b.slot_id WHERE b.venue_id=? AND s.starts_at>?
        ORDER BY s.starts_at,b.id LIMIT 100`).all(id,new Date().toISOString());
    },
  };
}

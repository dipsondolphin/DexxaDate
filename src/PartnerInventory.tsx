import {useEffect, useRef, useState} from 'react';
import {api} from './api';
import type {ReviewListing} from './PartnerListingReview';

type Slot = {id: string; startsAt: string; capacity: number; available: number; bookable: boolean};
type Booking = {id: string; guests: number; status: string; starts_at: string};
export function PartnerInventory({token, venues, enabled, formatDate}: {
  token: string; venues: ReviewListing[]; enabled: boolean; formatDate: (date: string) => string;
}) {
  const [venue, setVenue] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const selected = venues.find(item => item.id === venue);
  const endpoint = 'hospitality/partners/venues/' + venue;
  async function load() {
    const request = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const [inventory, orders] = await Promise.all([
        api<Slot[]>(endpoint + '/slots', token), api<Booking[]>(endpoint + '/bookings', token),
      ]);
      if (request === generation.current) {
        setSlots(inventory);
        setBookings(orders);
      }
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error ? cause.message : 'Availability is unavailable.');
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    setSlots([]);setBookings([]);
    if (venue) void load();
    return () => {generation.current++;};
  }, [venue, token, selected?.status]);

  async function toggle(slot: Slot) {
    const request = ++generation.current;
    setBusy(true);
    setError('');
    try {
      await api(endpoint + '/slots/' + slot.id, token, {method:'PATCH', body:{bookable:!slot.bookable}});
      if (request === generation.current) await load();
    } catch (cause) {
      if (request === generation.current) {
        setError(cause instanceof Error ? cause.message : 'Unable to update availability.');
        setBusy(false);
      }
    }
  }
  return <section className="account-panel listing-review">
    <h3>Reservation inventory</h3>
    {!enabled && <p className="form-caption">Partner reservations are off in this preview.</p>}
    <label>Venue<select value={venue} onChange={event => setVenue(event.target.value)}>
      <option value="">Choose a venue</option>
      {venues.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
    </select></label>
    {error && <p className="account-error" role="alert">{error}</p>}
    {selected && <>
      <button className="outline-button" type="button" disabled={busy} onClick={() => void load()}>Refresh inventory</button>
      {!busy && !slots.length && <p className="form-caption">No future slots. Add availability below.</p>}
      {slots.map(slot => <article key={slot.id}>
        <strong>{formatDate(slot.startsAt)}</strong>
        <p className="form-caption">{slot.available} of {slot.capacity} spaces available · {slot.bookable ? 'Open' : 'Private'}</p>
        <button className="outline-button" type="button" disabled={busy || !slot.bookable && (!enabled || selected.status !== 'published')}
          onClick={() => void toggle(slot)}>{slot.bookable ? 'Stop new reservations' : 'Open reservations'}</button>
      </article>)}
      {bookings.length > 0 && <><h4>Upcoming reservations</h4>
        {bookings.map(booking => <p className="form-caption" key={booking.id}>{formatDate(booking.starts_at)} · {booking.guests} guests · {booking.status} · {booking.id.slice(0, 8)}</p>)}
      </>}
    </>}
  </section>;
}

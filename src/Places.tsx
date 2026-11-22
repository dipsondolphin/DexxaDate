// solace-expressions-localized
// solace-localized
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, CalendarDays, Check, MapPin, Utensils, Coffee, Hotel, Plane, Heart, Globe, RefreshCw } from 'lucide-react';
import catalog from '../shared/hospitality-catalog.json';
import { api } from './api';
import { T, useLocale, regionData, regionLabel, displayMoney } from './i18n';
import { useDisplayRate } from './useDisplayRate';
import {PartnerListingReview, StaffListingReview, type ReviewListing} from './PartnerListingReview';
import {PartnerInventory} from './PartnerInventory';
import {VenueEvents} from './VenueEvents';
import './places.css';
type Venue = {
    id: string;
    name: string;
    city: string;
    country: string;
    category: string;
    description: string;
    amenities: string[];
    priceUsd: number;
    demo: boolean;
    featured: boolean;
    status: string;
    version?: number;
    reviewFeedback?: string;
};
type Slot = {
    id: string;
    startsAt: string;
    endsAt: string;
    capacity: number;
    available: number;
    priceUsd: number;
    demo: boolean;
};
type Booking = {
    id: string;
    venueName: string;
    city: string;
    startsAt: string;
    endsAt: string;
    guests: number;
    amountUsd: number;
    currency: string;
    status: string;
    demo: boolean;
    message?: string;
};
type Partner = {
    realBookingsEnabled?: boolean;
    application: null | {
        business_name: string;
        email: string;
        country: string;
        status: string;
    };
    venues: Venue[];
    quotes: {
        id: string;
        plan: string;
        amount_usd: number;
        status: string;
    }[];
};
export function Places({ token, onSignIn, embedded = false }: {
    token?: string;
    onSignIn?: () => void;
    embedded?: boolean;
}) {
    const { settings } = useLocale(), currency = regionData.regions.find(r => r.code === settings.country)!.currency, { rate } = useDisplayRate(currency);
    const [tab, setTab] = useState('Explore'), [venues, setVenues] = useState<Venue[]>([]), [city, setCity] = useState(''), [category, setCategory] = useState(''), [selected, setSelected] = useState<Venue | null>(null), [slots, setSlots] = useState<Slot[]>([]), [slot, setSlot] = useState(''), [guests, setGuests] = useState(2), [bookings, setBookings] = useState<Booking[]>([]), [partner, setPartner] = useState<Partner | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [confirmation, setConfirmation] = useState<Booking | null>(null);
    const [editVenue, setEditVenue] = useState(''), [draft, setDraft] = useState({ name: '', city: '', category: 'restaurant', description: '', priceUsd: '25', amenities: '' });
    const [canReview, setCanReview] = useState(false);
    const [partnerBookable, setPartnerBookable] = useState(false);
    const mounted = useRef(true), bookingKey = useRef(crypto.randomUUID());
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    useEffect(() => {
        if (!token) return;
        let active = true;
        api<{role:string}>('relationships/staff/me',token).then(value=>{
            if(active)setCanReview(['global_admin','admin'].includes(value.role));
        }).catch(()=>{if(active)setCanReview(false);});
        return ()=>{active=false;};
    },[token]);
    const date = (value: string) => new Intl.DateTimeFormat([settings.locale, 'en'], { dateStyle: 'medium', timeStyle: 'short', timeZone: settings.timeZone, hourCycle: settings.hourCycle }).format(new Date(value));
    const usd = (minor: number) => displayMoney(minor / 100, 'USD', settings.locale);
    const local = (minor: number) => rate?.rate && currency !== 'USD' ? '≈ ' + displayMoney(minor / 100 * rate.rate, currency, settings.locale) : '';
    const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'This action is temporarily unavailable.');
    async function loadVenues() {
        setBusy(true);
        setError('');
        try {
            const q = new URLSearchParams({ city, category });
            const data = await api<Venue[]>('hospitality/venues?' + q, null);
            if (mounted.current)
                setVenues(data);
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function loadAccount() {
        if (!token)
            return;
        const [b, p] = await Promise.all([api<Booking[]>('hospitality/bookings', token), api<Partner>('hospitality/partners/me', token)]);
        if (mounted.current) {
            setBookings(b);
            setPartner(p);
        }
    }
    useEffect(() => {
        void loadVenues();
        if (token)
            void loadAccount().catch(e => {
                if (mounted.current)
                    fail(e);
            });
    }, [token]);
    useEffect(() => { bookingKey.current = crypto.randomUUID(); setConfirmation(null); }, [slot, guests]);
    async function choose(venue: Venue) {
        setSelected(venue);
        setPartnerBookable(false);
        setSlots([]);
        setSlot('');
        setError('');
        setNotice('');
        setBusy(true);
        try {
            const data = await api<{
                slots: Slot[];
                realBookingAvailable: boolean;
            }>('hospitality/venues/' + venue.id + '/availability', null);
            if (!mounted.current)
                return;
            setSlots(data.slots);
            setPartnerBookable(data.realBookingAvailable);
            setSlot(data.slots.find(s => s.available >= guests)?.id || '');
            document.getElementById(embedded ? 'account-place-booking' : 'public-place-booking')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function reserve(e: FormEvent) {
        e.preventDefault();
        if (!token) {
            onSignIn?.();
            return;
        }
        setBusy(true);
        setError('');
        try {
            const result = await api<Booking>('hospitality/bookings', token, { method: 'POST', body: { slotId: slot, guests, idempotencyKey: bookingKey.current,
                ...selected && !selected.demo ? {confirmPartner:true,expectedPriceUsd:selected.priceUsd} : {},
            } });
            if (!mounted.current)
                return;
            setConfirmation(result);
            setNotice(result.demo ? 'Demo reservation recorded.' : 'Venue reservation confirmed.');
            await loadAccount();
            if (selected) {
                const data = await api<{
                    slots: Slot[];
                }>('hospitality/venues/' + selected.id + '/availability', null);
                if (mounted.current)
                    setSlots(data.slots);
            }
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function cancel(id: string) {
        if (!token)
            return;
        setBusy(true);
        setError('');
        try {
            await api('hospitality/bookings/' + id + '/cancel', token, { method: 'POST', body: {} });
            if (!mounted.current)
                return;
            setNotice('Reservation cancelled. Capacity has been released.');
            setConfirmation(null);
            await loadAccount();
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function apply(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (!token) {
            onSignIn?.();
            return;
        }
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError('');
        try {
            const r = await api<{
                message: string;
            }>('hospitality/partners/application', token, { method: 'POST', body: { businessName: f.get('businessName'), email: f.get('email'), country: f.get('country') } });
            if (!mounted.current)
                return;
            setNotice(r.message);
            await loadAccount();
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function quotePartner(plan: string) {
        if (!token) {
            onSignIn?.();
            return;
        }
        setBusy(true);
        setError('');
        try {
            const r = await api<{
                amount: number;
                message: string;
            }>('hospitality/partners/checkout-intents', token, { method: 'POST', body: { plan, cycle: 'monthly', provider: 'stripe' } });
            if (!mounted.current)
                return;
            setNotice(usd(r.amount) + ' · ' + r.message);
            await loadAccount();
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function saveVenue(e: FormEvent) {
        e.preventDefault();
        if (!token)
            return;
        setBusy(true);
        setError('');
        try {
            const version=partner?.venues.find(item=>item.id===editVenue)?.version;
            await api('hospitality/partners/venues' + (editVenue ? '/' + editVenue : ''), token, { method: editVenue ? 'PUT' : 'POST', body: { ...draft, version, country: partner?.application?.country || settings.country, priceUsd: Math.round(Number(draft.priceUsd) * 100), amenities: draft.amenities.split(',').map(v => v.trim()).filter(Boolean) } });
            if (!mounted.current)
                return;
            setNotice('Private venue draft saved. It is not published or bookable.');
            setEditVenue('');
            setDraft({ name: '', city: '', category: 'restaurant', description: '', priceUsd: '25', amenities: '' });
            await loadAccount();
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function saveSlot(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (!token)
            return;
        const form = e.currentTarget, f = new FormData(form);
        setBusy(true);
        setError('');
        try {
            await api('hospitality/partners/venues/' + f.get('venue') + '/slots', token, { method: 'POST', body: { startsAt: String(f.get('start')) + ':00Z', endsAt: String(f.get('end')) + ':00Z', capacity: Number(f.get('capacity')) } });
            if (!mounted.current)
                return;
            setNotice('Draft availability saved. Review and partner activation are required before public bookings.');
            form.reset();
        }
        catch (e) {
            if (mounted.current)
                fail(e);
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function listingAction(listing: ReviewListing, action: string) {
        if(!token)return;
        setBusy(true);setError('');setNotice('');
        try {
            await api('hospitality/partners/venues/'+listing.id+'/review',token,{
                method:'POST',body:{action,version:listing.version},
            });
            if(mounted.current){setNotice('Listing status updated.');await Promise.all([loadAccount(),loadVenues()]);}
        } catch(cause) {
            if(mounted.current)fail(cause);
        } finally {
            if(mounted.current)setBusy(false);
        }
    }
    return <section id={embedded ? 'account-places' : 'places'} className={'places-space ' + (embedded ? 'embedded-places' : '')}><div className="page-heading"><div><p className="eyebrow"><T text="GOOD CONNECTIONS DESERVE A BEAUTIFUL SETTING"/></p><h1><T text="Somewhere worth meeting."/></h1><p className="subtitle"><T text="Thoughtful tables, city escapes and experiences to share."/></p></div><span className="membership-emblem"><Heart size={26}/></span></div><div className="places-hero"><div><span className="eyebrow"><T text="SOLACE PLACES & EXPERIENCES"/></span><h2><T text="Make a little"/><br /><em><T text="memory together."/></em></h2><p><T text="From the first coffee to a weekend away. Find a setting for your next chapter."/></p></div><div className="places-hero-art"><Utensils size={62}/><Heart size={29}/><Plane size={37}/><Coffee size={40}/></div></div><div className="info-banner"><CalendarDays size={18}/><T text="Demo venues are labeled. Approved partner listings show venue details and indicative pricing."/></div><div className="tabs places-tabs">{['Explore', 'My reservations', 'For partners', ...(token ? ['Events'] : []), ...(canReview ? ['Review listings'] : [])].map(value => <button className={tab === value ? 'selected' : ''} key={value} onClick={() => { setTab(value); setError(''); setNotice(''); }}>{value}</button>)}</div>
 {error && <div className="account-error" role="alert">{error}</div>}{notice && <div className="account-notice" role="status">{notice}</div>}
 {tab === 'Explore' && <><form className="places-search" onSubmit={e => { e.preventDefault(); void loadVenues(); }}><label><T text="City"/><input value={city} onChange={e => setCity(e.target.value)} maxLength={80} placeholder="Lagos, Accra, London..."/></label><label><T text="Experience"/><select value={category} onChange={e => setCategory(e.target.value)}><option value=""><T text="Every kind of possibility"/></option>{catalog.categories.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label><button className="primary-button" disabled={busy}><T text="Find places"/><MapPin size={16}/></button></form><div className="venue-grid">{venues.map((v, index) => <article className="venue-card" key={v.id}><div className={'venue-art venue-art-' + (index % 4)}><span className="venue-sample"><T text={v.demo ? "FICTIONAL DEMO VENUE" : "PARTNER LISTING"}/></span>{v.category === 'cafe' ? <Coffee /> : v.category === 'hotel' ? <Hotel /> : v.category === 'travel' || v.category === 'holiday' ? <Plane /> : <Utensils />}<span className="venue-category">{catalog.categories.find(c => c.id === v.category)?.name}</span>{v.featured && <span className="venue-featured"><T text="Sample featured placement"/></span>}</div><div className="venue-copy"><p className="eyebrow"><MapPin size={12}/>{v.city} · {regionLabel(v.country, settings.locale)}</p><h2>{v.name}</h2><p>{v.description}</p><div className="interest-tags">{v.amenities.map(a => <span key={a}>{a}</span>)}</div><div className="venue-bottom"><div><strong>{usd(v.priceUsd)}</strong><small><T text="per person · illustrative"/></small>{local(v.priceUsd) && <small>{local(v.priceUsd)}<T text=" local estimate"/></small>}</div><button className="outline-button" disabled={busy} onClick={() => choose(v)}><T text={v.demo ? "Check availability" : "View listing"}/><ArrowUpRight size={15}/></button></div></div></article>)}</div>{!venues.length && !busy && <div className="empty"><MapPin /><h3><T text="A little further to explore."/></h3><p><T text="No published venues match this city and category."/></p></div>}{selected && <section id={embedded ? 'account-place-booking' : 'public-place-booking'} className="venue-booking account-panel"><button className="outline-button" onClick={() => setSelected(null)}><T text="Close availability"/></button><p className="eyebrow"><T text="A TIME FOR SOMETHING GOOD"/></p><h2>{selected.name}</h2>{!selected.demo && !partnerBookable ? <p className="form-caption">This venue has no open times for online reservations.</p> : <><p className="form-caption"><T text="Times below use "/>{settings.timeZone}<T text=". Inventory is checked again when you reserve."/></p><form onSubmit={reserve}><label><T text="Available time"/><select value={slot} required onChange={e => setSlot(e.target.value)}><option value=""><T text="Choose a time"/></option>{slots.map(s => <option disabled={s.available < guests} value={s.id} key={s.id}>{date(s.startsAt)} · {s.available}<T text=" guest places available"/></option>)}</select></label><label><T text="Guests"/><select value={guests} onChange={e => setGuests(Number(e.target.value))}>{[2, 3, 4, 5, 6, 7, 8].map(n => <option value={n} key={n}>{n}</option>)}</select></label><p className="booking-total"><T text="Indicative total: "/><strong>{usd(selected.priceUsd * guests)}</strong>{local(selected.priceUsd * guests) && <span>{local(selected.priceUsd * guests)}<T text=" · local estimate"/></span>}</p><label className="safety-checkbox"><input required type="checkbox"/><T text={selected.demo ? "I understand this is a demo reservation, with no real-world booking or payment." : "Confirm this venue reservation. Any listed charges are payable at the venue."}/></label><button className="primary-button" disabled={busy || !slot || Boolean(confirmation)}><T text={token ? selected.demo ? 'Reserve demo availability' : 'Confirm venue reservation' : 'Open account to reserve'}/><CalendarDays size={16}/></button></form>{confirmation && <div className="booking-confirmation" role="status"><Check /><h3><T text={confirmation.demo ? "Demo reservation recorded." : "Venue reservation confirmed."}/></h3><p><T text="Reference "/>{confirmation.id.slice(0, 8)} · {date(confirmation.startsAt)} · {confirmation.guests}<T text=" guests"/></p><p><T text={confirmation.demo ? "No real business has been contacted and no payment was taken." : "Save your reference for the venue. Pay any listed charges there."}/></p></div>}</>}</section>}</>}
 {tab === 'My reservations' && <>{!token ? <div className="empty"><CalendarDays /><h3><T text="Your next memory starts here."/></h3><p><T text="Sign in to view and manage your local demo reservations."/></p><button className="primary-button" onClick={onSignIn}><T text="Open my account"/><ArrowUpRight size={16}/></button></div> : <><button className="outline-button" disabled={busy} onClick={() => void loadAccount().catch(fail)}><RefreshCw size={15}/><T text="Refresh reservations"/></button>{!bookings.length && <div className="empty"><CalendarDays /><h3><T text="A little space in your calendar."/></h3><p><T text="Explore a venue and reserve a sample time to try the booking flow."/></p></div>}{bookings.map(b => <article className="reservation-card" key={b.id}><CalendarDays /><div><span className="status-pill"><T text={b.status === 'cancelled' ? 'Cancelled' : 'Demo inventory reserved'}/></span><h3>{b.venueName}</h3><p>{date(b.startsAt)} · {b.guests}<T text=" guests · "/>{b.city}</p><small><T text="Reference "/>{b.id.slice(0, 8)} · {usd(b.amountUsd)}<T text=" indicative total"/></small><p className="form-caption"><T text="Fictional venue. This is not a real-world confirmation or payment receipt."/></p></div>{['demo_reserved','confirmed'].includes(b.status) && Date.parse(b.startsAt)>Date.now() && <button className="outline-button" disabled={busy} onClick={() => cancel(b.id)}><T text="Cancel demo reservation"/></button>}</article>)}</>}</>}
 {tab === 'Events' && token && <VenueEvents token={token} venues={partner?.venues??[]} date={date}/>}
        {tab === 'Review listings' && token && canReview && <StaffListingReview token={token}/>}
        {tab === 'For partners' && <><div className="partner-intro"><p className="eyebrow"><T text="BECOME PART OF SOMEONE’S STORY"/></p><h2><T text="Your place."/><br /><em><T text="Their next chapter."/></em></h2><p><T text="For hospitality businesses, holiday providers and experience hosts. Apply for a city listing, prepare availability and explore subscription options."/></p></div><p className="pricing-note">{catalog.pricingNotice}<T text=" All partner checkout quotes are in USD. Local estimates use your selected display country."/></p><div className="partner-plan-grid">{catalog.plans.map(p => <article className="account-panel" key={p.id}><h3>{p.name}</h3><strong className="partner-price">{usd(p.monthlyUsd)}<small><T text="/ month · illustrative"/></small></strong>{local(p.monthlyUsd) && <p className="form-caption">{local(p.monthlyUsd)}<T text=" local estimate"/></p>}<p className="form-caption"><T text="Illustrative booking commission: "/>{p.commissionPercent}<T text="% after integrations launch."/></p><ul>{p.features.map(f => <li key={f}>{f}</li>)}</ul><button className="outline-button" disabled={busy} onClick={() => quotePartner(p.id)}><T text={token ? 'Prepare partner quote' : 'Open account to explore'}/><ArrowUpRight size={15}/></button></article>)}</div>{token ? <div className="partner-forms"><form className="account-panel" onSubmit={apply}><h3><T text="Apply as a hospitality partner."/></h3>{partner?.application && <p className="status-pill"><T text="Application: "/>{partner.application.status.replaceAll('_', ' ')}</p>}<label><T text="Business name"/><input required maxLength={100} name="businessName" defaultValue={partner?.application?.business_name || ''}/></label><label><T text="Business email"/><input type="email" required maxLength={254} name="email" defaultValue={partner?.application?.email || ''}/></label><label><T text="Country or territory"/><select name="country" defaultValue={partner?.application?.country || settings.country}>{regionData.regions.map(r => <option value={r.code} key={r.code}>{regionLabel(r.code, settings.locale)}</option>)}</select></label><p className="form-caption"><T text="Your application stays private. Submit each venue separately for listing review. Partner subscriptions are prepared as USD quotes."/></p><button className="primary-button" disabled={busy}><T text="Save partner application"/><Check size={16}/></button></form>{partner?.application && <>{!!partner.venues.length && <><PartnerListingReview items={partner.venues} busy={busy} onAction={(listing, action)=>void listingAction(listing,action)}/><PartnerInventory token={token} venues={partner.venues} enabled={Boolean(partner.realBookingsEnabled)} formatDate={date}/></>}<form className="account-panel" onSubmit={saveVenue}><h3><T text="Your venue drafts."/></h3><label><T text="Draft"/><select value={editVenue} onChange={e => { const id = e.target.value, v = partner.venues.find(v => v.id === id); setEditVenue(id); setDraft(v ? { name: v.name, city: v.city, category: v.category, description: v.description, priceUsd: String(v.priceUsd / 100), amenities: v.amenities.join(', ') } : { name: '', city: '', category: 'restaurant', description: '', priceUsd: '25', amenities: '' }); }}><option value=""><T text="Create a new draft"/></option>{partner.venues.map(v => <option value={v.id} key={v.id}>{v.name} · {v.status}</option>)}</select></label><label><T text="Venue name"/><input required maxLength={100} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })}/></label><label><T text="City"/><input required maxLength={80} value={draft.city} onChange={e => setDraft({ ...draft, city: e.target.value })}/></label><label><T text="Category"/><select value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })}>{catalog.categories.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label><label><T text="Tell couples about the experience"/><textarea required maxLength={1500} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })}/></label><label><T text="Indicative per-person price in USD"/><input type="number" min="0" max="100000" step="0.01" required value={draft.priceUsd} onChange={e => setDraft({ ...draft, priceUsd: e.target.value })}/></label><label><T text="Amenities (comma-separated, up to 12)"/><input maxLength={700} value={draft.amenities} onChange={e => setDraft({ ...draft, amenities: e.target.value })}/></label><p className="form-caption"><T text="Up to three private drafts are allowed in this pilot. Editing an existing listing returns it to private draft status for review."/></p><button className="primary-button" disabled={busy}><T text="Save venue draft"/><Check size={16}/></button></form>{partner.venues.length > 0 && <form className="account-panel" onSubmit={saveSlot}><h3><T text="Add draft availability."/></h3><label><T text="Venue"/><select name="venue">{partner.venues.map(v => <option value={v.id} key={v.id}>{v.name}</option>)}</select></label><label><T text="Start date & time (UTC)"/><input type="datetime-local" name="start" required/></label><label><T text="End date & time (UTC)"/><input type="datetime-local" name="end" required/></label><label><T text="Guest capacity"/><input type="number" name="capacity" min="2" max="1000" defaultValue="8" required/></label><p className="form-caption"><T text="Enter times in UTC. Slots must be in the future and must not overlap. Draft availability remains private until partner and listing activation."/></p><button className="primary-button" disabled={busy}><T text="Save availability"/><CalendarDays size={16}/></button></form>}</>}</div> : <div className="empty"><Globe /><h3><T text="Welcome your next connection."/></h3><p><T text="Open your account to save a partner application and venue drafts."/></p><button className="primary-button" onClick={onSignIn}><T text="Open my account"/><ArrowUpRight size={16}/></button></div>}</>}
 </section>;
}

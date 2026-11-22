import {useEffect,useRef,useState,type FormEvent} from 'react';
import {CalendarDays} from 'lucide-react';
import {api} from './api';
import type {ReviewListing} from './PartnerListingReview';

type VenueEvent={id:string;title:string;description:string;venue_name:string;city:string;starts_at:string;capacity:number;registered:number;cancelled:number};

export function VenueEvents({token,venues,date}: {token:string;venues:ReviewListing[];date:(value:string)=>string}) {
  const [enabled,setEnabled]=useState(false);
  const [city,setCity]=useState('');
  const [events,setEvents]=useState<VenueEvent[]>([]);
  const [joined,setJoined]=useState<VenueEvent[]>([]);
  const [hosted,setHosted]=useState<VenueEvent[]>([]);
  const [venue,setVenue]=useState('');
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const generation=useRef(0);
  const host='hospitality/partners/venues/'+venue+'/events';
  async function refresh(){
    const request=++generation.current;
    setBusy(true);setError('');
    try{
      const mine=await api<{enabled:boolean;items:VenueEvent[]}>('hospitality/events/me',token);
      if(request!==generation.current)return;
      setEnabled(mine.enabled);setJoined(mine.items);
      if(mine.enabled){
        const [catalog,owned]=await Promise.all([
          api<{items:VenueEvent[]}>('hospitality/events?'+new URLSearchParams({city:city.trim()}),token),
          venue?api<{items:VenueEvent[]}>(host,token):Promise.resolve({items:[]}),
        ]);
        if(request===generation.current){setEvents(catalog.items);setHosted(owned.items);}
      }
    }catch(cause){
      if(request===generation.current)setError(cause instanceof Error?cause.message:'Unable to load events.');
    }finally{if(request===generation.current)setBusy(false);}
  }
  useEffect(()=>{setHosted([]);void refresh();return()=>{generation.current++;};},[token,venue]);
  async function change(path:string,method:string,body:unknown,message:string){
    const request=++generation.current;
    setBusy(true);setError('');setNotice('');
    try{
      await api(path,token,{method,body});
      if(request===generation.current){setNotice(message);await refresh();return true;}
    }catch(cause){if(request===generation.current)setError(cause instanceof Error?cause.message:'Unable to update this event.');}
    finally{if(request===generation.current)setBusy(false);}
    return false;
  }
  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget, fields=new FormData(form);
    const startsAt=new Date(String(fields.get('start')));
    if(!Number.isFinite(startsAt.getTime())){setError('Choose a valid time.');return;}
    if(await change(host,'POST',{title:fields.get('title'),description:fields.get('description'),
      startsAt:startsAt.toISOString(),capacity:Number(fields.get('capacity'))},'Event listed.'))form.reset();
  }
  return <section className="account-panel listing-review">
    <CalendarDays size={23} aria-hidden="true"/><h3>Relationship events</h3>
    {error&&<p className="account-error" role="alert">{error}</p>}
    {notice&&<p className="account-notice" role="status">{notice}</p>}
    {!busy&&!enabled&&<p className="form-caption">Partner events are off in this preview.</p>}
    {enabled&&<>
      <form onSubmit={event=>{event.preventDefault();void refresh();}}><label>City<input value={city} maxLength={80} onChange={event=>setCity(event.target.value)}/></label>
        <button className="outline-button" disabled={busy}>Find events</button></form>
      {events.map(event=>{
        const attending=joined.some(item=>item.id===event.id);
        return <article key={event.id}><h4>{event.title}</h4><p>{event.description}</p>
          <p className="form-caption">{event.venue_name} · {event.city} · {date(event.starts_at)} · {Math.max(0,event.capacity-event.registered)} places</p>
          <button className="outline-button" type="button" disabled={busy||attending||event.registered>=event.capacity} onClick={()=>void change(
            'hospitality/events/'+event.id+'/registration','PUT',{},'Registration confirmed.'
          )}>{attending?'Registered':'Register'}</button></article>;
      })}
      {!busy&&!events.length&&<p className="form-caption">No upcoming events in this view.</p>}
    </>}
    {joined.length>0&&<><h4>My registrations</h4>{joined.map(event=><article key={event.id}>
      <strong>{event.title}</strong><p className="form-caption">{date(event.starts_at)} · {event.cancelled?'Cancelled':'Registered'}</p>
      <button className="outline-button" type="button" disabled={busy} onClick={()=>void change(
        'hospitality/events/'+event.id+'/registration','DELETE',undefined,'Registration removed.'
      )}>Remove registration</button>
    </article>)}</>}
    {enabled&&venues.length>0&&<><h4>Host an event</h4><label>Venue<select disabled={busy} value={venue} onChange={event=>setVenue(event.target.value)}>
      <option value="">Choose a published venue</option>
      {venues.filter(item=>item.status==='published').map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
      {venue&&<><form onSubmit={create}>
        <label>Event name<input name="title" required maxLength={80}/></label>
        <label>Description<textarea name="description" required maxLength={600}/></label>
        <label>Start time (your device time zone)<input name="start" type="datetime-local" required/></label>
        <label>Capacity<input name="capacity" type="number" required min={2} max={100} defaultValue={10}/></label>
        <button className="primary-button" disabled={busy}>List free event</button>
      </form>{hosted.map(event=><article key={event.id}><strong>{event.title}</strong>
        <p className="form-caption">{event.registered} registrations · {event.cancelled?'Cancelled':date(event.starts_at)}</p>
        {!event.cancelled&&<button type="button" className="outline-button" disabled={busy} onClick={()=>void change(
          host+'/'+event.id,'PATCH',{cancel:true},'Event cancelled.'
        )}>Cancel event</button>}</article>)}</>}
    </>}
  </section>;
}

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {MapPin} from 'lucide-react';
import {api} from './api';
import {displayMoney, regionLabel, useLocale} from './i18n';

type Place = {id:string; name:string; city:string; country:string; demo:boolean; priceUsd:number; amenities:string[]};
type Times = {realBookingAvailable:boolean; slots:{id:string; startsAt:string; available:number}[]};
export function DateVenueSuggestions({onPick}: {onPick:(name:string)=>void}) {
  const [city,setCity]=useState('');
  const [items,setItems]=useState<Place[]|null>(null);
  const [schedule,setSchedule]=useState<{id:string;data:Times}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const generation=useRef(0);
  const {settings}=useLocale();
  useEffect(()=>()=>{generation.current++;},[]);
  async function search(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const request=++generation.current;
    setBusy(true);setSchedule(null);setError('');setItems(null);
    try{
      const params=new URLSearchParams({city:city.trim()});
      const result=await api<Place[]>('hospitality/venues?'+params,null);
      if(request===generation.current)setItems(result.filter(place=>!place.demo).slice(0,6));
    }catch(cause){
      if(request===generation.current)setError(cause instanceof Error?cause.message:'Venue search is unavailable.');
    }finally{if(request===generation.current)setBusy(false);}
  }
  async function times(place:Place){
    const request=++generation.current;
    setBusy(true);setError('');setSchedule(null);
    try{
      const data=await api<Times>('hospitality/venues/'+encodeURIComponent(place.id)+'/availability',null);
      if(request===generation.current)setSchedule({id:place.id,data});
    }catch(cause){
      if(request===generation.current)setError(cause instanceof Error?cause.message:'Venue availability is unavailable.');
    }finally{if(request===generation.current)setBusy(false);}
  }
  return <details className="account-panel date-venue-suggestions">
    <summary><MapPin size={17} aria-hidden="true"/> Find a place to meet</summary>
    <p className="form-caption">Search published partner venues by city. Adding a venue fills in your private plan.</p>
    <form onSubmit={search}><label>City<input required maxLength={80} value={city} onChange={event=>setCity(event.target.value)}/></label>
      <button className="outline-button" disabled={busy||!city.trim()}>Search places</button></form>
    {error&&<p role="alert" className="account-error">{error}</p>}
    {busy&&<p role="status" className="form-caption">Checking Places…</p>}
    {items?.length===0&&<p className="form-caption">No published partner venues in this city.</p>}
    {items?.map(place=><article key={place.id}>
      <h4>{place.name}</h4>
      <p className="form-caption">{place.city}, {regionLabel(place.country,settings.locale)} · {displayMoney(place.priceUsd/100,'USD',settings.locale)} per person</p>
      {place.amenities.length>0&&<p className="form-caption">{place.amenities.join(' · ')}</p>}
      <div className="date-actions">
        <button type="button" className="outline-button" disabled={busy} onClick={()=>void times(place)}>Check open times</button>
        <button type="button" className="outline-button" disabled={busy} onClick={()=>onPick([place.name,place.city].join(' · ').slice(0,140))}>Add to plan</button>
      </div>
      {schedule?.id===place.id&&(schedule.data.realBookingAvailable
        ? <ul>{schedule.data.slots.filter(slot=>slot.available>=2).slice(0,3).map(slot=><li key={slot.id}>
          {new Date(slot.startsAt).toLocaleString(settings.locale,{timeZone:settings.timeZone})} · {slot.available} places
        </li>)}</ul>
        : <p className="form-caption">No open times for online reservations.</p>)}
    </article>)}
  </details>;
}

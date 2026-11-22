import {PrivateVideo} from './ProfileVideo';
import {PrivateProfileVoice} from './PrivateProfileVoice';
import {PrivatePhoto} from './ProfilePhotos';
// solace-expressions-localized
// solace-localized
import { T } from './i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bookmark, Heart, Search, SlidersHorizontal } from 'lucide-react';
import { api, type Member } from './api';
import { ProfileDetails } from './ProfileEditor';
import { SavedSearches } from './SavedSearches';
import './saved-searches.css';
import './member-connections.css';
const emptyFilters={city:'',country:'',relationshipGoal:'',languages:'',educationLevel:'',petPreference:'',foodPreferences:'',sports:'',workStyle:''};
type Interest={id:string;recipient:string;status:string};
export function MemberDiscovery({ token, member, onOpenConnection }: {
    token: string;
    member: Member;
    onOpenConnection: (id:string) => void;
}) {
    const [nextCursor,setNextCursor]=useState<string|null>(null),[remaining,setRemaining]=useState<number|null>(null),[quotaLimited,setQuotaLimited]=useState(false);
    const mounted = useRef(true);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const [filters, setFilters] = useState(emptyFilters), [applied, setApplied] = useState(filters), [people, setPeople] = useState<Member[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [started, setStarted] = useState(false);
    const [shortlist,setShortlist]=useState<Member[]|null>(null);
    const [unavailable,setUnavailable]=useState(0);
    const [savedIds,setSavedIds]=useState<Set<string>>(new Set());
    const [confirm,setConfirm]=useState(''),[interests,setInterests]=useState<Record<string,Interest>>({});
    const woman=member.gender==='woman';
    async function readInterests(visible:Member[]){
        if(!woman||!visible.length)return;
        try{
            const r=await api<{items:Interest[]}>('relationships/connections/interest-status',token,{method:'POST',body:{members:visible.map(person=>person.id)}});
            if(mounted.current)setInterests(old=>({...old,...Object.fromEntries(r.items.map(item=>[item.recipient,item]))}));
        }catch{/* A failed status lookup cannot grant an interest; the server still validates the write. */}
    }
    async function openSaved() {
        setBusy(true);setError('');setNotice('');
        try {
            const result=await api<{items:Member[];unavailable:number}>('profiles/me/saved',token);
            if (!mounted.current) return;
            setShortlist(result.items);setUnavailable(result.unavailable);
            setSavedIds(new Set(result.items.map(person=>person.id)));
            await readInterests(result.items);
        } catch (cause) {
            if (mounted.current) setError(cause instanceof Error ? cause.message : 'Unable to open saved profiles.');
        } finally { if (mounted.current) setBusy(false); }
    }
    async function changeSaved(id:string,save:boolean) {
        setBusy(true);setError('');setNotice('');
        try {
            await api('profiles/me/saved/'+encodeURIComponent(id),token,{method:save?'PUT':'DELETE'});
            if (!mounted.current) return;
            setSavedIds(previous=>{
                const updated=new Set(previous);
                if (save) updated.add(id); else updated.delete(id);
                return updated;
            });
            if (!save) setShortlist(previous=>previous?.filter(person=>person.id!==id)??null);
            setNotice(save?'Profile saved privately.':'Saved profile removed.');
        } catch (cause) {
            if (mounted.current) setError(cause instanceof Error ? cause.message : 'Unable to update saved profiles.');
        } finally { if (mounted.current) setBusy(false); }
    }
    async function clearUnavailable() {
        setBusy(true);setError('');
        try {
            await api('profiles/me/saved',token,{method:'DELETE'});
            if (mounted.current) {
                await openSaved();
                setNotice('Unavailable saves removed.');
            }
        } catch (cause) {
            if (mounted.current) setError(cause instanceof Error ? cause.message : 'Unable to remove unavailable saves.');
        } finally { if (mounted.current) setBusy(false); }
    }
    async function discover(reset: boolean, override?: typeof emptyFilters) {
        setBusy(true);
        setError('');
        setNotice('');
        setShortlist(null);
        const selected = override ?? (reset ? filters : applied);
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(selected))
            if (v.trim())
                params.set(k, v.trim());
        if (!reset && nextCursor)
            params.set('after', nextCursor);
        try {
            const result = await api<{items:Member[];nextCursor:string|null;remaining:number;quotaLimited:boolean}>('profiles/discovery?' + params, token);
            if (!mounted.current)
                return;
            setPeople(reset ? result.items : [...people, ...result.items.filter(p => !people.some(old => old.id === p.id))]);
            setSavedIds(previous=>{
                const updated=new Set(previous);
                for(const person of result.items){
                    if(person.saved)updated.add(person.id);else updated.delete(person.id);
                }
                return updated;
            });
            setNextCursor(result.nextCursor);setRemaining(result.remaining);
            setQuotaLimited(result.quotaLimited);
            setApplied(selected);
            setStarted(true);
            await readInterests(result.items);
            if (result.quotaLimited)
                setNotice('You’ve reached today’s new-profile limit. Discovery resets at 00:00 UTC.');
            else if (!result.items.length)
                setNotice(result.nextCursor?'No matching profiles in this batch. You can keep exploring.':'No more profiles with these shared details. Try adjusting your search.');
        }
        catch (e) {
            if (mounted.current)
                setError(e instanceof Error ? e.message : 'Discovery unavailable.');
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function interest(id: string) {
        setBusy(true);
        setError('');
        try {
            const connection=await api<Interest>('relationships/connections', token, { method: 'POST', body: { recipient: id } });
            if (!mounted.current)
                return;
            setInterests(previous=>({...previous,[id]:connection}));setConfirm('');
            setNotice(connection.status==='accepted'?'You both accepted. Open the connection to continue.':'Interest sent. They can choose whether to accept.');
        }
        catch (e) {
            if (mounted.current)
                setError(e instanceof Error ? e.message : 'Unable to send interest.');
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    function search(e: FormEvent) { e.preventDefault(); void discover(true); }
    function applySavedSearch(saved: Record<string, string>) {
        const next = {...emptyFilters, ...saved};
        setFilters(next);
        void discover(true, next);
    }
    async function pass(id:string){setBusy(true);setError('');try{await api('profiles/me/passes',token,{method:'POST',body:{subject:id}});if(mounted.current){setPeople(old=>old.filter(p=>p.id!==id));setNotice('Suggestion hidden. Restore hidden suggestions from your profile’s discovery privacy settings.');}}catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Unable to hide this suggestion.');}finally{if(mounted.current)setBusy(false);}}
    return <section className="member-discovery"><div className="section-heading"><div><p className="eyebrow"><T text="THOUGHTFUL DISCOVERY"/></p><h2><T text="Find your kind of person."/></h2></div><SlidersHorizontal size={19}/></div><div className="member-discovery-intro"><p className="form-caption"><T text={woman?"You can show interest. If they accept, you choose when to send the first message.":"You can explore and save verified profiles. Women start with an interest. You can accept or decline from Connections."}/></p></div><nav className="workflow-filters" aria-label="Discovery views"><button type="button" className="outline-button" disabled={busy} aria-pressed={!shortlist} onClick={()=>{setShortlist(null);setError('');setNotice('');}}>Explore</button><button type="button" className="outline-button" disabled={busy} aria-pressed={Boolean(shortlist)} onClick={()=>void openSaved()}><Bookmark size={15}/>Saved profiles</button></nav>{!shortlist&&<><form onSubmit={search} className="account-panel"><label><T text="City"/><input maxLength={100} value={filters.city} onChange={e=>setFilters({...filters,city:e.target.value})} placeholder="Lagos"/></label><details className="discovery-advanced"><summary><T text="More filters · Plus"/></summary><div className="discovery-filter-grid">{Object.entries(filters).filter(([key])=>key!=="city").map(([key, value]) => <label key={key}>{({ city: 'City', country: 'Country · Plus', languages: 'Languages · Plus', workStyle: 'Work style · Plus', relationshipGoal: 'Relationship intention · Plus', educationLevel: 'Education · Plus', petPreference: 'Pets · Plus', foodPreferences: 'Food preferences · Plus', sports: 'Sports · Plus' } as Record<string, string>)[key]}<input maxLength={100} value={value} onChange={e => setFilters({ ...filters, [key]: e.target.value })} placeholder="Search shared answers"/></label>)}</div></details><p className="form-caption"><T text="Search checks only details members chose to share. Free includes city search; other filters require Plus or above. Each new profile counts toward your daily discovery allowance."/></p><button className="primary-button" disabled={busy}><T text={busy ? 'One moment…' : 'Explore members'}/><Search size={15}/></button></form><SavedSearches key={token} token={token} filters={filters} busy={busy} onApply={applySavedSearch}/></>}{error && <div className="account-error" role="alert">{error} <button type="button" className="outline-button" onClick={()=>window.dispatchEvent(new CustomEvent("solace-account-section",{detail:"membership"}))}><T text="Explore memberships"/></button></div>}{notice && <div className="account-notice" role="status">{notice}</div>}{!shortlist&&remaining!==null&&<p className="discovery-status">{remaining} new profile discoveries left today. Shared ground compares exact shared answers; AI is inactive.</p>}{shortlist && <p className="form-caption">{!shortlist.length && 'No visible profiles saved.'} {unavailable > 0 && `${unavailable} saved ${unavailable === 1 ? 'profile is' : 'profiles are'} currently unavailable.`}</p>}{shortlist&&unavailable>0&&<button type="button" className="outline-button" disabled={busy} onClick={()=>void clearUnavailable()}>Remove unavailable saves</button>}<div className="community-grid">{(shortlist??people).map(p => <article className="community-card" key={p.id}>{p.photos?.[0]&&<div className="discovery-member-photo"><PrivatePhoto token={token} id={p.photos[0].id} alt={`${p.name}’s shared profile photo`}/></div>}<h2>{p.name}</h2><p>{p.bio}</p>{!!p.sharedGround?.signals.length&&<div className="shared-ground">{p.sharedGround.signals.map(signal=><p key={signal.key}><strong>{signal.label}:</strong> {signal.values.join(' · ')}</p>)}</div>}<details className="member-details"><summary><T text="View full profile"/></summary><div className="member-photo-strip">{p.photos?.slice(1).map(photo=><PrivatePhoto token={token} id={photo.id} key={photo.id} alt={`${p.name}’s shared profile photo`}/>)}</div>{p.video&&<PrivateVideo token={token} id={p.video.id}/>}{p.voice&&<PrivateProfileVoice token={token} id={p.voice.id} duration={p.voice.duration}/>}<ProfileDetails details={p.details}/></details>{woman&&p.gender==='man'&&<div className="discovery-interest-state">{interests[p.id] ? <><span className="status-pill"><T text={interests[p.id].status==='accepted'?'Mutually accepted':interests[p.id].status==='pending'?'Interest sent':'Connection closed'}/></span>{['pending','accepted'].includes(interests[p.id].status)&&<button className="outline-button" onClick={()=>onOpenConnection(interests[p.id].id)}><T text="View connection"/></button>}</>:confirm===p.id?<div className="discovery-interest-confirm" role="group" aria-label="Confirm interest"><p><T text="Send an interest to "/><strong>{p.name}</strong>?</p><p className="form-caption"><T text="You can write after they accept."/></p><button className="primary-button" disabled={busy} onClick={()=>void interest(p.id)}><Heart size={15}/><T text={busy?'Sending…':'Send interest'}/></button><button className="outline-button" disabled={busy} onClick={()=>setConfirm('')}><T text="Cancel"/></button></div>:<button className="primary-button" disabled={busy} onClick={()=>setConfirm(p.id)}><T text="Show interest"/><Heart size={15}/></button>}</div>}<div className="discovery-profile-actions"><button className="outline-button" disabled={busy} onClick={()=>void changeSaved(p.id,!shortlist&&!savedIds.has(p.id))}><Bookmark size={15}/>{shortlist||savedIds.has(p.id)?'Remove saved profile':'Save profile'}</button>{!shortlist&&<button className="outline-button" disabled={busy} onClick={()=>pass(p.id)}>Hide this suggestion</button>}</div></article>)}</div>{!shortlist && started && nextCursor && !quotaLimited && <button className="outline-button load-more" disabled={busy} onClick={() => discover(false)}><T text="Explore more profiles"/></button>}</section>;
}

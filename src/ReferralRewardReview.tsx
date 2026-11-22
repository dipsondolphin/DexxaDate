import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {RefreshCw,Search} from 'lucide-react';
import {api,ApiError} from './api';
import './referral-review.css';

type RewardStatus='pending'|'awarded'|'held'|'reversed';
type ReviewAction='hold'|'release'|'reverse';
type Reward={reference:string;completion:number;joinedAt:string;earnedAt:string|null;rewardStatus:RewardStatus;version:number;reason:string;recentActivity?:number};
type Detail=Reward&{events:{role:string;action:ReviewAction;reason:string;at:string}[];moreEvents:boolean};
type Page={items:Reward[];nextCursor:string|null};
const base='referrals/staff/rewards';
const statusLabel:Record<RewardStatus,string>={pending:'Pending qualification',awarded:'Reward earned',held:'Under review',reversed:'Reward reversed'};
const actionLabel:Record<ReviewAction,string>={hold:'Place on hold',release:'Release hold',reverse:'Reverse 100 credits'};
const reasonLabel:Record<string,string>={duplicate_account:'Suspected duplicate account',false_profile:'False profile information',reward_manipulation:'Reward manipulation',cleared:'Concern cleared'};
const date=(value:string)=>new Date(value).toLocaleString();
const errorMessage=(cause:unknown)=>cause instanceof Error?cause.message:'Referral review is temporarily unavailable.';

export function ReferralRewardReview({token,role}:{token:string;role:string}){
 const [filter,setFilter]=useState('held'),[page,setPage]=useState<Page|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [reference,setReference]=useState(''),[detail,setDetail]=useState<Detail|null>(null),[lookupBusy,setLookupBusy]=useState(false),[detailError,setDetailError]=useState('');
 const [selectedAction,setSelectedAction]=useState<ReviewAction|null>(null),[saving,setSaving]=useState(false),[notice,setNotice]=useState('');
 const pageRequest=useRef(0),detailRequest=useRef(0),submitting=useRef(false),focusTarget=useRef<HTMLElement>(null);
 const admin=role==='admin'||role==='global_admin';

 const load=useCallback(async(before?:string)=>{
  const id=++pageRequest.current;
  if(!before)setPage(null);
  setLoading(true);setError('');
  const search=new URLSearchParams({view:filter});
  if(before)search.set('before',before);
  try{
   const result=await api<Page>(base+'?'+search,token);
   if(id===pageRequest.current)setPage(old=>({...result,items:before&&old?[...old.items,...result.items]:result.items}));
  }catch(cause){if(id===pageRequest.current)setError(errorMessage(cause));}
  finally{if(id===pageRequest.current)setLoading(false);}
 },[filter,token]);
 useEffect(()=>{void load();return()=>{pageRequest.current++;};},[load]);
 useEffect(()=>()=>{detailRequest.current++;},[token]);
 useEffect(()=>{if(detail)focusTarget.current?.focus();},[detail]);

 async function open(value:string){
  const ref=value.trim().toLowerCase(),id=++detailRequest.current;
  setReference(ref);setDetail(null);setSelectedAction(null);setDetailError('');setLookupBusy(true);
  try{
   const result=await api<Detail>(base+'/'+encodeURIComponent(ref),token);
   if(id===detailRequest.current)setDetail(result);
  }catch(cause){if(id===detailRequest.current)setDetailError(errorMessage(cause));}
  finally{if(id===detailRequest.current)setLookupBusy(false);}
 }

 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!detail||!selectedAction||submitting.current)return;
  const form=event.currentTarget,fields=new FormData(form);
  const action=selectedAction,ref=detail.reference;
  submitting.current=true;setSaving(true);setDetailError('');setNotice('');
  try{
   await api(base+'/'+ref+'/'+action,token,{method:'POST',body:{
    version:detail.version,reason:action==='release'?'cleared':fields.get('reason'),
    ...(action==='reverse'?{password:fields.get('password'),code:fields.get('code')}:{}),
   }});
   setNotice(action==='reverse'?'100 credits reversed. The original award stays in the ledger.':action==='hold'?'Referral reward placed under review.':'Hold released. Any pending award still requires 80% profile completion.');
   await Promise.all([open(ref),load()]);
  }catch(cause){
   if(cause instanceof ApiError&&cause.status===409)await Promise.all([open(ref),load()]);
   setDetailError(errorMessage(cause));
  }finally{
   if(action==='reverse'){
    const password=form.elements.namedItem('password') as HTMLInputElement|null;
    const code=form.elements.namedItem('code') as HTMLInputElement|null;
    if(password)password.value='';
    if(code)code.value='';
   }
   submitting.current=false;setSaving(false);
  }
 }

 return <section className="account-panel referral-review">
  <div className="operations-row"><h3>Referral reward review</h3><button className="outline-button" disabled={loading||saving} onClick={()=>{void load();}}><RefreshCw size={16}/>Refresh queue</button></div>
  <form className="referral-review-controls" onSubmit={event=>{event.preventDefault();setNotice('');void open(reference);}}>
   <label>Reward reference<input value={reference} onChange={event=>setReference(event.target.value)} maxLength={32} pattern="[A-Fa-f0-9]{32}" autoComplete="off" required disabled={saving}/></label>
   <button className="outline-button" disabled={lookupBusy||saving}><Search size={16}/>Find reward</button>
  </form>
  {notice&&<p className="account-notice" role="status">{notice}</p>}
  {detailError&&<p className="account-error" role="alert">{detailError}</p>}
  {detail&&<article className="referral-review-card" aria-label="Reward details" ref={focusTarget} tabIndex={-1}>
   <div className="operations-row"><h4>Reward details</h4><span className="status-pill">{statusLabel[detail.rewardStatus]}</span></div>
   <p className="reward-reference">{detail.reference}</p>
   <p>{detail.completion}% recorded profile completion · Joined {date(detail.joinedAt)}</p>
   {detail.earnedAt&&<p>Original award · 100 credits · {date(detail.earnedAt)}</p>}
   {detail.reason&&<p>Review reason · {reasonLabel[detail.reason]}</p>}
   {detail.events.length>0&&<details><summary>Review history</summary><ul>{detail.events.map((event,index)=><li key={event.at+index}>{actionLabel[event.action]} · {reasonLabel[event.reason]} · {event.role.replaceAll('_',' ')} · {date(event.at)}</li>)}</ul>{detail.moreEvents&&<small>Showing the latest 20 decisions.</small>}</details>}
   {!selectedAction&&detail.rewardStatus!=='reversed'&&<div className="referral-review-actions">
    {detail.rewardStatus==='held'?<>
     <button className="outline-button" disabled={saving} onClick={()=>setSelectedAction('release')}>Release hold</button>
     {admin&&detail.earnedAt&&<button className="outline-button" disabled={saving} onClick={()=>setSelectedAction('reverse')}>Review credit reversal</button>}
    </>:<button className="outline-button" disabled={saving} onClick={()=>setSelectedAction('hold')}>Place on hold</button>}
   </div>}
   {selectedAction&&<form key={selectedAction} className="referral-review-decision" onSubmit={submit}>
    <fieldset disabled={saving}>
     <legend>{actionLabel[selectedAction]}</legend>
     {selectedAction==='release'?<p className="form-caption">A pending reward will be checked again against the 80% requirement.</p>:<label>Review reason<select name="reason" required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(reasonLabel).filter(([value])=>value!=='cleared').map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>}
     {selectedAction==='reverse'&&<>
      <p className="form-caption">This records a permanent debit of 100 credits against the original award.</p>
      <label>Current password<input name="password" type="password" autoComplete="current-password" minLength={12} maxLength={128} required/></label>
      <label>Fresh authenticator code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required/></label>
     </>}
     <div className="referral-review-actions"><button className="primary-button">{saving?'Saving…':actionLabel[selectedAction]}</button><button className="outline-button" type="button" onClick={()=>setSelectedAction(null)}>Cancel</button></div>
    </fieldset>
   </form>}
  </article>}
  <div className="referral-review-controls"><label>Queue<select value={filter} disabled={saving} onChange={event=>setFilter(event.target.value)}>
   <option value="held">Under review</option><option value="activity">Recent invite activity</option><option value="all">All referrals</option><option value="reversed">Reversed</option>
  </select></label></div>
  {filter==='activity'&&<p className="form-caption">Shows referrals from inviters with at least five joins in the last 24 hours. Activity alone does not change credits.</p>}
  {error&&<p className="account-error" role="alert">{error}</p>}
  {loading&&!page&&<p className="form-caption" role="status">Loading referrals…</p>}
  {page&&!page.items.length&&<p className="form-caption">No referrals in this view.</p>}
  {page?.items.map(reward=><article className="referral-review-card" key={reward.reference}>
   <div className="operations-row"><strong>{reward.completion}% recorded completion</strong><span className="status-pill">{statusLabel[reward.rewardStatus]}</span></div>
   <p>{date(reward.joinedAt)}{Boolean(reward.recentActivity)&&' · Recent invite activity'}</p>
   <small className="reward-reference">{reward.reference}</small>
   <div className="referral-review-actions"><button className="outline-button" disabled={lookupBusy||saving} onClick={()=>{setNotice('');void open(reward.reference);}}>Review reward</button></div>
  </article>)}
  {page?.nextCursor&&<button className="outline-button" disabled={loading||saving} onClick={()=>{void load(page.nextCursor??undefined);}}>Earlier referrals</button>}
 </section>;
}

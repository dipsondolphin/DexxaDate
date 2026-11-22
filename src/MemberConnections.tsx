import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,Heart,MessageCircle,RefreshCw,ShieldCheck} from 'lucide-react';
import {api,ApiError,type Connection} from './api';
import {ConnectionJourney,SharedConnectionProfile} from './ConnectionJourney';
import {T} from './i18n';
import './member-connections.css';

type Card=Connection&{paused:boolean;memberName:string|null;available:boolean;canAccept:boolean};
type Page={account:string;items:Card[];nextCursor:string|null};
type View='all'|'incoming'|'sent'|'accepted';
const views:[View,string][]=[['all','All connections'],['incoming','Received'],['sent','Sent'],['accepted','Connected']];

export function MemberConnections({token,target,showJourney,verified,onDiscover,onOpenChat,onVerify}:{
 token:string;target:string;showJourney:boolean;verified:boolean;onDiscover:()=>void;onOpenChat:(id:string)=>void;onVerify:()=>void;
}){
 const [page,setPage]=useState<Page|null>(null),[focus,setFocus]=useState<Card|null>(null),[view,setView]=useState<View>('all');
 const [targetAccount,setTargetAccount]=useState('');
 const [profile,setProfile]=useState(''),[journey,setJourney]=useState(''),[busy,setBusy]=useState(''),[loading,setLoading]=useState(true);
 const [error,setError]=useState(''),[focusError,setFocusError]=useState(''),[notice,setNotice]=useState('');
 const [before,setBefore]=useState<string[]>([]);
 const cursor=before.at(-1),generation=useRef(0),flight=useRef(0),targetFlight=useRef(0),mutation=useRef(false),focused=useRef<HTMLElement>(null);
 const load=useCallback(async(foreground=false)=>{
  if(mutation.current)return;
  const current=++flight.current;if(foreground){setLoading(true);setError('');}
  try{
   const data=await api<Page>('relationships/connections?view=member'+(cursor?'&before='+encodeURIComponent(cursor):''),token);
   if(current===flight.current){setPage(data);setError('');}
  }catch(cause){if(current===flight.current&&foreground)setError(cause instanceof Error?cause.message:'Could not load your connections.');}
  finally{if(current===flight.current)setLoading(false);}
 },[token,cursor]);
 const loadTarget=useCallback(async()=>{
  if(!target)return;
  const current=generation.current,request=++targetFlight.current;
  try{
   const data=await api<{account:string;connection:Card}>(`relationships/connections/${encodeURIComponent(target)}/overview`,token);
   if(current===generation.current&&request===targetFlight.current&&!mutation.current){setFocus(data.connection);setTargetAccount(data.account);setFocusError('');}
  }catch(cause){if(current===generation.current&&request===targetFlight.current&&!mutation.current){
   if(cause instanceof ApiError&&[403,404].includes(cause.status))setFocus(null);
   setFocusError('This connection could not be opened. You can still browse your connections below.');
  }}
 },[token,target]);
 useEffect(()=>{
  generation.current++;setFocus(null);setTargetAccount('');setFocusError('');setJourney(showJourney?target:'');setProfile('');setBusy('');setNotice('');
  if(target)void loadTarget();
  return()=>{generation.current++;};
 },[loadTarget,target,showJourney]);
 useEffect(()=>{
  void load(true);
  const refresh=()=>{if(!document.hidden&&!mutation.current){void load();void loadTarget();}};
  const interval=window.setInterval(refresh,15000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{flight.current++;clearInterval(interval);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
 },[load,loadTarget]);
 useEffect(()=>{if(focus?.id===target)focused.current?.focus({preventScroll:true});},[focus?.id,target]);

 async function decide(c:Card,action:'accept'|'decline'){
  if(mutation.current)return;
  const current=generation.current;mutation.current=true;flight.current++;targetFlight.current++;setLoading(false);setBusy(c.id);setError('');setNotice('');
  try{
   const result=await api<{status:string}>(`relationships/connections/${encodeURIComponent(c.id)}/${action}`,token,{method:'POST',body:{}});
   if(current!==generation.current)return;
   const next={...c,status:result.status,canAccept:false,available:result.status==='accepted',memberName:result.status==='accepted'?c.memberName:null};
   setPage(old=>old&&({...old,items:old.items.map(item=>item.id===c.id?next:item)}));
   setFocus(old=>old?.id===c.id?next:old);setProfile('');
   setNotice(result.status==='accepted'?'Interest accepted. She can send the first message when she’s ready.':'Interest declined. This connection is closed.');
   window.dispatchEvent(new Event('solace-notifications-changed'));
  }catch(cause){if(current===generation.current)setError(cause instanceof Error?cause.message:'Could not update this connection.');}
  finally{mutation.current=false;if(current===generation.current){setBusy('');void load();void loadTarget();}}
 }

 function card(c:Card,isFocus=false){
  const outgoing=c.initiator===(page?.account||targetAccount);
  const title=c.memberName||'Connection';
  const pending=c.status==='pending',connected=c.status==='accepted';
  const label=connected?(c.available?'Mutually accepted':'Unavailable'):pending?(outgoing?'Interest sent':'Interest received'):c.status==='declined'?'Declined':'Closed';
  return <article key={c.id} ref={isFocus?focused:undefined} tabIndex={isFocus?-1:undefined} className={'member-connection-card'+(isFocus?' highlighted':'')}>
   <div className="member-connection-heading"><span className="connection-initial" aria-hidden="true">{c.memberName?.charAt(0)||<Heart size={18}/>}</span><div><h3><T text={title}/></h3><p><T text={label}/></p></div>{c.available&&<ShieldCheck size={19} aria-label="Identity verified"/>}</div>
   <p className="member-connection-note"><T text={!c.available&&['pending','accepted'].includes(c.status)?'Verified interaction is currently unavailable. Safety controls stay available.':
    pending?(outgoing?'They can accept or decline. You’ll see their decision here.':'Review what she chose to share. Accept only if you’d like to connect.'):
    connected?(c.paused?'This conversation is paused.':c.started?'Your conversation is open.':outgoing?'You can send the first message when you’re ready.':'She’ll send the first message when she’s ready.'): 'This connection can’t be reopened.'}/></p>
   <div className="member-connection-actions">
    {connected&&c.available&&<button className="primary-button" onClick={()=>onOpenChat(c.id)}><MessageCircle size={16}/><T text={!c.started&&outgoing&&!c.paused?'Write the first hello':'Open conversation'}/></button>}
    {pending&&c.available&&<button className="outline-button" aria-expanded={profile===c.id} onClick={()=>setProfile(profile===c.id?'':c.id)}><T text={profile===c.id?'Hide shared profile':'View shared profile'}/></button>}
    {c.canAccept&&<button className="primary-button" disabled={Boolean(busy)} onClick={()=>void decide(c,'accept')}><T text={busy===c.id?'Updating…':'Accept interest'}/></button>}
    {pending&&!outgoing&&<button className="outline-button" disabled={Boolean(busy)||!(page?.account||targetAccount)} onClick={()=>void decide(c,'decline')}><T text="Decline interest"/></button>}
    {connected&&c.available&&<button className="outline-button" aria-expanded={journey===c.id} onClick={()=>setJourney(journey===c.id?'':c.id)}><T text="Our connection journey"/></button>}
   </div>
   {pending&&c.available&&profile===c.id&&<SharedConnectionProfile key={c.id} token={token} id={c.id}/>}
   {connected&&c.available&&journey===c.id&&<ConnectionJourney key={c.id} token={token} id={c.id}/>}
  </article>;
 }
 const items=page?.items.filter(c=>c.id!==focus?.id&&(view==='all'||view==='accepted'&&c.status==='accepted'||c.status==='pending'&&(view==='sent'?c.initiator===page.account:view==='incoming'&&c.recipient===page.account)))??[];
 return <section className="member-connections" aria-label="Your member connections">
  <div className="section-heading"><div><p className="eyebrow"><T text="BOTH PEOPLE CHOOSE"/></p><h2><T text="Your connections."/></h2></div><button className="outline-button" disabled={loading||Boolean(busy)} onClick={()=>{void load(true);void loadTarget();}}><RefreshCw size={15}/><T text="Refresh"/></button></div>
  <p className="form-caption"><T text="Women send the first interest. Both members choose to connect before she sends the first message."/></p>
  {notice&&<p className="account-notice" role="status"><T text={notice}/></p>}{(error||focusError)&&<p className="account-error" role="alert">{error||focusError}</p>}
  {focus&&card(focus,true)}
  <nav className="workflow-filters member-connection-filters" aria-label="Connection filters">{views.map(([id,label])=><button type="button" className={'outline-button '+(view===id?'active':'')} key={id} aria-pressed={view===id} onClick={()=>setView(id)}><T text={label}/></button>)}</nav>
  {loading&&!page&&<p className="form-caption" role="status"><T text="Opening your connections…"/></p>}
  {!loading&&page&&!items.length&&!focus&&<p className="form-caption"><T text={view==='all'?'No connections on this page yet.':'No connections match this filter on this page.'}/></p>}
  <div className="member-connection-list">{items.map(c=>card(c))}</div>
  {(Boolean(before.length)||page?.nextCursor)&&<div className="member-connection-actions">
   {before.length>0&&<button className="outline-button" disabled={loading} onClick={()=>setBefore(before.slice(0,-1))}><T text="Newer connections"/></button>}
   {page?.nextCursor&&<button className="outline-button" disabled={loading} onClick={()=>setBefore([...before,page.nextCursor!])}><T text="Older connections"/></button>}
  </div>}
  <button className="outline-button member-connection-discover" onClick={verified?onDiscover:onVerify}><T text={verified?'Discover verified members':'Identity verification'}/><ArrowRight size={15}/></button>
 </section>;
}

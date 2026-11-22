import {lazy,Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {Archive,ArchiveRestore,ArrowLeft,MessageCircle,RefreshCw,Send,ShieldCheck,Lock,Check,Star} from 'lucide-react';
import {api,ApiError} from './api';
import {useLiveInbox} from './useLiveInbox';
import {T,useLocale} from './i18n';
import './inbox.css';
const ChatPhotoComposer=lazy(()=>import('./ChatPhotos').then(m=>({default:m.ChatPhotoComposer})));
const ChatPhotoViewer=lazy(()=>import('./ChatPhotos').then(m=>({default:m.ChatPhotoViewer})));
const VoiceComposer=lazy(()=>import('./VoiceMessages').then(m=>({default:m.VoiceComposer})));
const VoicePlayer=lazy(()=>import('./VoiceMessages').then(m=>({default:m.VoicePlayer})));
const Calls=lazy(()=>import('./Calls').then(m=>({default:m.Calls})));
type LiveSettings={presence:boolean;typing:boolean;readReceipts:boolean;version:number};
type Signals={online:boolean;typing:boolean;typingExpiresIn:number;readReceipts:boolean;peerReadThrough:number|null};
type Message={clientId?:string;photo?:{id:string;width:number;height:number;available:boolean}|null;kind?:string;voiceNote?:{id:string;duration:number;available:boolean}|null;id:string;sender:string;body:string;created_at:string;sequence:number};
type Organization={favorite:boolean;archived:boolean;version:number};
type Thread={id:string;initiator:string;recipient:string;status:string;started:number;paused:boolean;canSend:boolean;available:boolean;memberId:string;memberName:string;unread:number;lastMessage:Message|null;organization:Organization};
type Conversation=Pick<Thread,'id'|'initiator'|'recipient'|'status'|'started'|'paused'|'canSend'|'available'|'organization'>;
type History={account:string;connection:Conversation;messages:Message[];nextBefore:string|null;hasMoreAfter:boolean};
type Filter='Inbox'|'Unread'|'Favorites'|'Archived';
const filters:Filter[]=['Inbox','Unread','Favorites','Archived'];
const filterHelp:Record<Filter,string>={
 Inbox:'Conversations you haven’t archived. New messages bring a conversation back here.',
 Unread:'Conversations with unread messages, including those you archived.',
 Favorites:'Starred conversations, including those you archived.',
 Archived:'Conversations you’ve set aside. You can open or restore any of them.',
};
const emptyFilters:Record<Filter,string>={
 Inbox:'No conversations in the inbox.',Unread:'No unread conversations.',
 Favorites:'No favorites yet.',Archived:'No archived conversations.',
};
export function MemberInbox({token,initialThread='',showCalls=true}:{token:string;initialThread?:string;showCalls?:boolean}){
 const {settings}=useLocale();
 const [account,setAccount]=useState(''),[threads,setThreads]=useState<Thread[]>([]),[selected,setSelected]=useState(initialThread),[messages,setMessages]=useState<Message[]>([]),[nextBefore,setNextBefore]=useState<string|null>(null),[draft,setDraft]=useState(''),[loading,setLoading]=useState(false),[sending,setSending]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[listError,setListError]=useState(''),[unavailable,setUnavailable]=useState(false),[moreNew,setMoreNew]=useState(false),[safetyOperation,setSafetyOperation]=useState('report');
 const [liveSettings,setLiveSettings]=useState<LiveSettings|null>(null),[liveError,setLiveError]=useState(''),[settingsBusy,setSettingsBusy]=useState(false),[signals,setSignals]=useState<Signals|null>(null);
 const [unconfirmed,setUnconfirmed]=useState(false);
 const [filter,setFilter]=useState<Filter>('Inbox'),[conversation,setConversation]=useState<Conversation|null>(null),[organizing,setOrganizing]=useState(false);
 const [before,setBefore]=useState<string[]>([]),[older,setOlder]=useState<string|null>(null),[listLoading,setListLoading]=useState(true);
 const listRequest=useRef(0),listCursor=useRef<string|undefined>(undefined),listFilter=useRef<Filter>('Inbox');
 const liveEpoch=useRef(0),signalFlight=useRef(false),typingSent=useRef(0),typingStop=useRef<number|undefined>(undefined);
 const readAck=useRef(0),readFlight=useRef(false),pendingHistory=useRef(false),epoch=useRef(0),active=useRef(true),flight=useRef(false),sendingRef=useRef(false),lastSequence=useRef(0),log=useRef<HTMLDivElement>(null),title=useRef<HTMLHeadingElement>(null),scroll=useRef<{bottom?:boolean;height?:number}>({}),retry=useRef<{connection:string;body:string;key:string}|null>(null);
 const closedThreads=useRef(new Set<string>());
 useEffect(()=>{setSelected(initialThread);},[initialThread]);
 useEffect(()=>{document.body.classList.toggle('conversation-open',Boolean(selected));return()=>document.body.classList.remove('conversation-open');},[selected]);
 const listed=threads.find(t=>t.id===selected);
 const details=conversation?.id===selected?conversation:null;
 const current=listed&&details
  ? {...listed,...details,organization:details.organization.version>listed.organization.version?details.organization:listed.organization}
  : listed??(details?{...details,memberName:'Your connection'}:undefined);
 const canCompose=Boolean(details?.available&&details.canSend&&!unavailable);
 const beforeHello=Boolean(details?.available&&!details.started&&!details.paused&&!unavailable);
 function closeLocally(id:string,terminal=true){
  if(terminal){if(closedThreads.current.size>=40)closedThreads.current.delete(closedThreads.current.values().next().value!);closedThreads.current.add(id);}
  setThreads(old=>old.map(thread=>thread.id===id?{...thread,status:'closed',available:false,canSend:false,lastMessage:null,unread:0}:thread));
  window.dispatchEvent(new CustomEvent('solace-thread-closed',{detail:id}));
  if(id!==selected)return;
  epoch.current++;flight.current=false;pendingHistory.current=false;retry.current=null;
  setMessages([]);setDraft('');setUnconfirmed(false);setNextBefore(null);setMoreNew(false);setLoading(false);setSignals(null);setUnavailable(true);
 }
 const streamState=useLiveInbox(token,()=>{window.dispatchEvent(new Event('solace-calls-changed'));window.dispatchEvent(new Event('solace-voice-changed'));window.dispatchEvent(new Event('solace-photos-changed'));void loadList();if(selected){void history('after');void loadSignals();}},id=>{closeLocally(id);if(id===selected)setNotice('This connection is closed.');});
 useEffect(()=>{if(streamState!=='live')setSignals(null);},[streamState]);
 useEffect(()=>{let alive=true;api<LiveSettings>('relationships/live-settings',token).then(r=>{if(alive)setLiveSettings(r);}).catch(e=>{if(alive)setLiveError(e.message);});return()=>{alive=false;};},[token]);
 async function saveLive(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!liveSettings)return;const f=new FormData(e.currentTarget);setSettingsBusy(true);setLiveError('');try{setLiveSettings(await api<LiveSettings>('relationships/live-settings',token,{method:'PUT',body:{version:liveSettings.version,presence:f.get('presence')==='on',typing:f.get('typing')==='on',readReceipts:f.get('readReceipts')==='on'}}));setNotice('Live privacy choices saved.');if(selected)void loadSignals();}catch(e){setLiveError(e instanceof Error?e.message:'Live settings could not be saved.');}finally{setSettingsBusy(false);}}
 async function loadSignals(){if(!selected||signalFlight.current)return;signalFlight.current=true;const generation=liveEpoch.current;try{const r=await api<Signals>(`relationships/connections/${encodeURIComponent(selected)}/live`,token);if(active.current&&generation===liveEpoch.current){setSignals(r);}}catch{if(active.current&&generation===liveEpoch.current)setSignals(null);}finally{if(generation===liveEpoch.current)signalFlight.current=false;}}
 useEffect(()=>{liveEpoch.current++;signalFlight.current=false;setSignals(null);typingSent.current=0;clearTimeout(typingStop.current);if(!selected)return;void loadSignals();return()=>{clearTimeout(typingStop.current);void api(`relationships/connections/${encodeURIComponent(selected)}/typing`,token,{method:'POST',body:{active:false}}).catch(()=>{});};},[selected,token]);
 useEffect(()=>{if(!signals?.typing)return;const timer=window.setTimeout(()=>setSignals(old=>old?{...old,typing:false}:old),signals.typingExpiresIn);return()=>clearTimeout(timer);},[signals]);
 function stopTyping(){clearTimeout(typingStop.current);if(selected&&typingSent.current){void api(`relationships/connections/${encodeURIComponent(selected)}/typing`,token,{method:'POST',body:{active:false}}).catch(()=>{});typingSent.current=0;}}
 function changeDraft(value:string){setDraft(value);if(!selected||!liveSettings?.typing||document.hidden)return;if(!value.trim()){stopTyping();return;}if(Date.now()-typingSent.current>=4500){typingSent.current=Date.now();void api(`relationships/connections/${encodeURIComponent(selected)}/typing`,token,{method:'POST',body:{active:true}}).catch(()=>{});}clearTimeout(typingStop.current);typingStop.current=window.setTimeout(stopTyping,1800);}

 const clock=(value:string)=>new Intl.DateTimeFormat([settings.locale,'en'],{dateStyle:'short',timeStyle:'short',timeZone:settings.timeZone,hourCycle:settings.hourCycle}).format(new Date(value));
 async function loadList(){
  const request=++listRequest.current;
  const query=new URLSearchParams({order:'activity',filter:listFilter.current.toLowerCase()});
  if(listCursor.current)query.set('before',listCursor.current);
  try{
   const r=await api<{account:string;items:Thread[];nextCursor:string|null}>('relationships/conversations?'+query,token);
   if(!active.current||request!==listRequest.current)return;
   setAccount(r.account);setThreads(r.items.map(thread=>closedThreads.current.has(thread.id)?{...thread,status:'closed',available:false,canSend:false,lastMessage:null,unread:0}:thread));setOlder(r.nextCursor);setListError('');
  }catch(e){
   if(active.current&&request===listRequest.current)setListError(e instanceof Error?e.message:'Inbox unavailable');
  }finally{
   if(active.current&&request===listRequest.current)setListLoading(false);
  }
 }
 function openPage(cursors:string[]){
  listCursor.current=cursors.at(-1);
  setBefore(cursors);
  setListLoading(true);
  void loadList();
 }
 function changeFilter(next:Filter){
  if(next===listFilter.current&&!listCursor.current)return;
  listFilter.current=next;
  setFilter(next);
  openPage([]);
 }
 useEffect(()=>{active.current=true;void loadList();const poll=()=>{if(!document.hidden)void loadList();};const timer=setInterval(poll,30000);document.addEventListener('visibilitychange',poll);window.addEventListener('focus',poll);return()=>{active.current=false;epoch.current++;listRequest.current++;clearInterval(timer);document.removeEventListener('visibilitychange',poll);window.removeEventListener('focus',poll);};},[token]);
 async function updateOrganization(field:'favorite'|'archived'){
  if(!current?.available||organizing||sending||unavailable)return;
  const generation=epoch.current;
  const requested={...current.organization,[field]:!current.organization[field]};
  setOrganizing(true);setError('');setNotice('');
  try{
   const saved=await api<Organization>(`relationships/connections/${encodeURIComponent(current.id)}/organization`,token,{method:'PUT',body:requested});
   if(!active.current||generation!==epoch.current)return;
   const apply=<T extends Conversation>(thread:T):T=>thread.id===current.id&&thread.organization.version<saved.version
    ? {...thread,organization:saved}
    : thread;
   setThreads(old=>old.map(apply));
   setConversation(old=>old&&apply(old));
   setNotice(field==='favorite'?(saved.favorite?'Added to favorites.':'Removed from favorites.'):(saved.archived?'Conversation archived.':'Conversation moved to your inbox.'));
  }catch(e){
   if(active.current&&generation===epoch.current)setError(e instanceof Error?e.message:'Conversation settings could not be saved.');
  }finally{
   if(active.current){setOrganizing(false);void loadList();}
  }
 }
 async function history(mode:'latest'|'before'|'after'='after',generation=epoch.current){if(!selected||closedThreads.current.has(selected)||generation!==epoch.current)return;if(flight.current){if(mode==='after')pendingHistory.current=true;return;}flight.current=true;setLoading(true);const query=mode==='before'&&nextBefore?'?before='+nextBefore:mode==='after'&&lastSequence.current?'?after='+lastSequence.current:'';
  try{const r=await api<History>(`relationships/connections/${encodeURIComponent(selected)}/history${query}`,token);if(!active.current||generation!==epoch.current)return;setAccount(r.account);setUnavailable(false);setMoreNew(r.hasMoreAfter);
   const pending=retry.current;
   if(pending?.connection===selected&&r.messages.some(message=>message.sender===r.account&&message.clientId===pending.key)){
    retry.current=null;setUnconfirmed(false);setDraft(old=>old.trim()===pending.body?'':old);setError('');setNotice('Message sent.');
   }setConversation(old=>old?.id===selected&&old.organization.version>r.connection.organization.version?{...r.connection,organization:old.organization}:r.connection);
   scroll.current=mode==='before'?{height:log.current?.scrollHeight||0}:{bottom:mode==='latest'||!log.current||log.current.scrollHeight-log.current.scrollTop-log.current.clientHeight<100};
   setMessages(old=>mode==='latest'?r.messages:[...new Map((mode==='before'?[...r.messages,...old]:[...old,...r.messages]).map(m=>[m.id,m])).values()].sort((a,b)=>a.sequence-b.sequence));if(mode!=='after'||!query)setNextBefore(r.nextBefore);
   if(r.messages.length)lastSequence.current=Math.max(lastSequence.current,r.messages[r.messages.length-1].sequence);

  }catch(e){if(!active.current||generation!==epoch.current)return;if(e instanceof ApiError&&[403,404].includes(e.status)){closeLocally(selected,false);void loadList();}setError(e instanceof Error?e.message:'Unable to load messages');}finally{if(generation===epoch.current){flight.current=false;setLoading(false);if(pendingHistory.current){pendingHistory.current=false;void history('after',generation);}}}
 }
 useEffect(()=>{const generation=++epoch.current;flight.current=false;pendingHistory.current=false;readAck.current=0;readFlight.current=false;lastSequence.current=0;retry.current=null;setUnconfirmed(false);setConversation(null);setMessages([]);setNextBefore(null);setDraft('');setError('');setNotice('');setUnavailable(false);setMoreNew(false);if(!selected)return;void history('latest',generation);title.current?.focus();const poll=()=>{if(!document.hidden&&!sendingRef.current)void history('after',generation);};const timer=setInterval(poll,30000);document.addEventListener('visibilitychange',poll);window.addEventListener('focus',poll);return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',poll);window.removeEventListener('focus',poll);};},[selected,token]);
 useEffect(()=>{if(!log.current)return;if(scroll.current.height!==undefined)log.current.scrollTop+=log.current.scrollHeight-scroll.current.height;else if(scroll.current.bottom)log.current.scrollTop=log.current.scrollHeight;scroll.current={};},[messages]);
 useEffect(()=>{
  const generation=epoch.current,area=log.current;if(!selected||!area||unavailable)return;let timer:number|undefined;
  const acknowledge=()=>{clearTimeout(timer);timer=window.setTimeout(async()=>{if(document.hidden||!document.hasFocus()||readFlight.current||generation!==epoch.current)return;const bounds=area.getBoundingClientRect(),visibleTop=Math.max(0,bounds.top),visibleBottom=Math.min(window.innerHeight,bounds.bottom);if(visibleBottom<=visibleTop)return;let through=0;
   for(const element of area.querySelectorAll<HTMLElement>('[data-message-sequence]')){const rect=element.getBoundingClientRect();if(rect.bottom>visibleTop&&rect.top<visibleBottom)through=Math.max(through,Number(element.dataset.messageSequence)||0);}
   if(through<=readAck.current)return;readFlight.current=true;
   try{await api(`relationships/connections/${encodeURIComponent(selected)}/read`,token,{method:'POST',body:{through}});if(active.current&&generation===epoch.current){readAck.current=through;void loadList();window.dispatchEvent(new Event('solace-notifications-changed'));}}catch{}finally{if(generation===epoch.current)readFlight.current=false;}
  },180);};
  acknowledge();area.addEventListener('scroll',acknowledge,{passive:true});window.addEventListener('scroll',acknowledge,{passive:true});window.addEventListener('resize',acknowledge);window.addEventListener('focus',acknowledge);document.addEventListener('visibilitychange',acknowledge);
  return()=>{clearTimeout(timer);area.removeEventListener('scroll',acknowledge);window.removeEventListener('scroll',acknowledge);window.removeEventListener('resize',acknowledge);window.removeEventListener('focus',acknowledge);document.removeEventListener('visibilitychange',acknowledge);};
 },[messages,selected,token,unavailable]);
 async function send(e:FormEvent){e.preventDefault();const body=draft.trim();if(!selected||!canCompose||!body||sendingRef.current||flight.current)return;const generation=epoch.current;setSending(true);sendingRef.current=true;setError('');setNotice('');if(!retry.current||retry.current.connection!==selected||retry.current.body!==body)retry.current={connection:selected,body,key:crypto.randomUUID()};
  try{await api(`relationships/connections/${encodeURIComponent(selected)}/messages`,token,{method:'POST',body:{text:body,clientId:retry.current.key}});if(generation!==epoch.current||!active.current)return;setDraft('');stopTyping();retry.current=null;setUnconfirmed(false);setNotice('Message sent.');await history('after',generation);await loadList();}catch(e){if(generation===epoch.current&&active.current){
   if(e instanceof ApiError&&[403,404].includes(e.status)){closeLocally(selected,false);setError(e.message);void loadList();}
   else if(e instanceof ApiError&&e.status>=500&&retry.current){setUnconfirmed(true);setNotice('');void history('after',generation);}
   else if(retry.current){setError(e instanceof Error?e.message:'Could not send the message.');void history('after',generation);}
  }}finally{sendingRef.current=false;if(active.current)setSending(false);}
 }
 async function safety(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!selected)return;const f=new FormData(e.currentTarget),operation=String(f.get('operation'));setSending(true);sendingRef.current=true;setError('');setNotice('');const generation=epoch.current;
  try{const r=await api<{id?:string}>(`relationships/connections/${encodeURIComponent(selected)}/${operation}`,token,{method:'POST',body:operation==='report'?{reason:f.get('reason'),details:f.get('details')||'',block:f.get('block')==='on'}:{}});if(generation!==epoch.current)return;setNotice(operation==='report'?`Report recorded. Reference ${r.id?.slice(0,8)}. Check Safety controls for updates.`:'Connection closed.');if(operation!=='report'||f.get('block')==='on'){closeLocally(selected);}await loadList();}catch(e){if(generation===epoch.current)setError(e instanceof Error?e.message:'Unable to apply safety action');}finally{sendingRef.current=false;if(active.current)setSending(false);}}
 return <section id="account-messages" className="member-inbox"><div className="section-heading"><div><p className="eyebrow">ROOM FOR A REAL CONVERSATION</p><h2>Your conversations.</h2></div><button className="outline-button" disabled={sending} onClick={()=>openPage([])}><RefreshCw size={15}/>Refresh conversations</button></div><p className="form-caption">Women begin the conversation after mutual consent. Text messages are stored on this server. Live updates run while your inbox is visible; reconnecting catches up from saved history. No automatic call recording or AI processing is active.</p>{listError&&<p className="account-error" role="alert">{listError}</p>}
 <div className="inbox-live-bar"><span className={'inbox-live-state '+streamState}><i/>{streamState==='live'?'Live updates connected':streamState==='paused'?'Live updates paused':streamState==='reconnecting'?'Reconnecting · saved messages remain available':'Connecting live updates…'}</span><span>Privacy comes first</span></div>
 <details className="inbox-live-settings"><summary>Online status, typing & read privacy</summary><p>Each option starts off and works only when both people enable it. Online status is shown while your verified inbox is connected. No last-seen timestamp or draft text is shared.</p>{liveError&&<p className="account-error" role="alert">{liveError}</p>}{liveSettings&&<form key={liveSettings.version} onSubmit={saveLive}><label><input name="presence" type="checkbox" defaultChecked={liveSettings.presence}/>Share my online status with accepted connections</label><label><input name="typing" type="checkbox" defaultChecked={liveSettings.typing}/>Share when I am typing</label><label><input name="readReceipts" type="checkbox" defaultChecked={liveSettings.readReceipts}/>Share read receipts</label><button className="outline-button" disabled={settingsBusy}>{settingsBusy?'Saving…':'Save live privacy choices'}</button></form>}</details>
 <div className={'inbox-grid '+(selected?'has-selection':'')}>
 <aside className="inbox-sidebar" aria-label="Account conversations">
  <nav className="inbox-filters" aria-label="Conversation filters">
   {filters.map(option=><button type="button" key={option} aria-pressed={filter===option} onClick={()=>changeFilter(option)}>{option}</button>)}
  </nav>
  <p className="inbox-filter-caption">{filterHelp[filter]}</p>
  {listLoading?<p className="inbox-filter-caption" role="status">Loading conversations…</p>:<>
   {!threads.length&&<div className="inbox-empty"><MessageCircle size={30}/><p>{emptyFilters[filter]}</p></div>}
   {threads.map(t=><button key={t.id} className={'inbox-person '+(selected===t.id?'selected':'')} onClick={()=>setSelected(t.id)}
    aria-label={`Open conversation with ${t.memberName}${t.unread?', '+t.unread+' unread':''}`} aria-pressed={selected===t.id}>
    <span className="inbox-avatar">{t.memberName.charAt(0)}</span>
    <span className="inbox-person-copy"><strong>{t.memberName} {t.organization.favorite&&<Star size={12} aria-label="Favorite"/>}</strong>
     <small>{t.lastMessage?.body||(t.status==='accepted'?'A little space for a first hello.':t.status==='pending'?'Awaiting mutual consent':'Connection unavailable')}</small></span>
    {t.unread>0&&<span className="inbox-count">{t.unread>99?'99+':t.unread}</span>}
   </button>)}
   {(before.length>0||older)&&<div className="inbox-pages">
    {before.length>0&&<button className="outline-button" onClick={()=>openPage(before.slice(0,-1))}>Newer</button>}
    {older&&<button className="outline-button" onClick={()=>openPage([...before,older])}>Older</button>}
   </div>}
  </>}
 </aside>
 <div className="inbox-thread">{showCalls&&<Suspense fallback={<p className="form-caption">Opening call controls…</p>}><Calls token={token} account={account} connectionId={selected} threads={threads} onOpen={setSelected}/></Suspense>}{!selected?<div className="inbox-empty"><MessageCircle size={38}/><h3>Choose a conversation.</h3><p>Your shared next chapter can start with one thoughtful question.</p></div>:<><header className="inbox-header"><button className="icon-button inbox-back" aria-label="Back to conversations" onClick={()=>setSelected('')}><ArrowLeft size={20}/></button><span className="inbox-avatar">{current?.memberName.charAt(0)||'M'}</span><div><h3 tabIndex={-1} ref={title}>{current?.memberName||'Your connection'}</h3><small>{signals?.online?<span className="inbox-online"><i/>Online now</span>:current?.available?'Mutually accepted':'Connection '+(current?.status||'unavailable')}</small></div><ShieldCheck size={19}/></header>
 {current?.available&&!unavailable&&<div className="inbox-organization" role="group" aria-label="Private conversation organization">
  <button type="button" className="outline-button" aria-pressed={current.organization.favorite} disabled={organizing||sending} onClick={()=>void updateOrganization('favorite')}>
   <Star size={15} aria-hidden="true"/>{current.organization.favorite?'Remove favorite':'Add favorite'}
  </button>
  <button type="button" className="outline-button" disabled={organizing||sending} onClick={()=>void updateOrganization('archived')}>
   {current.organization.archived?<ArchiveRestore size={15} aria-hidden="true"/>:<Archive size={15} aria-hidden="true"/>}
   {current.organization.archived?'Move to inbox':'Archive'}
  </button>
 </div>}
 {error&&<p className="account-error" role="alert">{error}</p>}{notice&&<p className="account-notice" role="status"><Check size={14}/>{notice}</p>}
 <div className="inbox-log" role="log" aria-label="Conversation messages" aria-live="polite" ref={log}>{nextBefore&&<button className="outline-button inbox-older" disabled={loading||sending} onClick={()=>history('before')}>Load older messages</button>}{!messages.length&&<div className="inbox-empty"><Lock size={25}/><p>{loading?'Loading your conversation…':unavailable||!current?.available?'This connection is unavailable. Safety controls remain available.':current?.initiator===account?'Your first hello sets the tone.':'She’ll begin when she’s ready. You can reply after her first message.'}</p></div>}{messages.map(m=><article className={'inbox-message '+(m.sender===account?'mine':'')} key={m.id} data-message-sequence={m.sequence}>{m.kind==='photo'?<><p>Photo shared privately</p>{m.photo?<Suspense fallback={<small>Opening photo controls…</small>}><ChatPhotoViewer id={m.photo.id} token={token} available={m.photo.available}/></Suspense>:<small>Photo no longer available</small>}</>:m.kind==='voice'?<><p>Voice message · 0:{Math.ceil(m.voiceNote?.duration||0).toString().padStart(2,'0')}</p>{m.voiceNote?<Suspense fallback={<small>Opening voice controls…</small>}><VoicePlayer id={m.voiceNote.id} token={token} available={m.voiceNote.available}/></Suspense>:<small>Voice message unavailable</small>}</>:<p>{m.body}</p>}<time dateTime={m.created_at}>{clock(m.created_at)}</time>{m.sender===account&&<span className="inbox-receipt">{signals?.readReceipts&&signals.peerReadThrough!==null&&m.sequence<=signals.peerReadThrough?'Read':'Sent'}</span>}</article>)}</div>
 {signals?.typing&&!unavailable&&<div className="inbox-typing" role="status"><span><i/><i/><i/></span>{current?.memberName||'Your connection'} is typing…</div>}
 {moreNew&&<button className="outline-button" disabled={loading||sending} onClick={()=>history('after')}>Load more new messages</button>}
 {beforeHello&&<p className="inbox-first-hello"><T text={details?.initiator===account?'You’re both connected. Start with something you noticed in their profile.':'You’re both connected. You can reply as soon as she sends the first message.'}/></p>}
 {unconfirmed&&<div className="inbox-first-hello" role="status"><p>Delivery is not confirmed. You can retry this same message without sending a duplicate.</p><button type="button" className="outline-button" disabled={loading||sending} onClick={()=>{retry.current=null;setUnconfirmed(false);setNotice('Draft unlocked. The earlier attempt may already have been delivered.');}}>Unlock draft</button></div>}
 <form className="inbox-composer" onSubmit={send}>
  <label className="inbox-compose-label"><T text="Your message"/><textarea aria-label="Your message" value={draft} onChange={e=>changeDraft(e.target.value)} onBlur={stopTyping} maxLength={2000} rows={2} disabled={sending||unconfirmed||!canCompose} placeholder={canCompose?'A little curiosity goes a long way…':details?.paused?'This conversation is paused.':'Waiting for the first message or connection approval.'}/><small>{draft.length}/2000</small></label>
  <button className="primary-button" aria-label={unconfirmed?'Retry same message':'Send account message'} title={unconfirmed?'Retry same message':'Send message'} disabled={sending||loading||!canCompose||!draft.trim()}><Send size={17}/></button>
 </form>
 {details?.started===1&&details.available&&!unavailable&&<details className="inbox-extras"><summary><T text="Photos and voice messages"/></summary> <Suspense fallback={<p className="form-caption">Opening voice controls…</p>}><VoiceComposer key={selected} token={token} connectionId={selected} canSend={canCompose} available={Boolean(current?.available)&&!unavailable} name={current?.memberName||'your connection'} onSent={()=>{void history('latest');void loadList();}}/></Suspense>
 <Suspense fallback={<p className="form-caption">Opening photo controls…</p>}><ChatPhotoComposer key={selected} token={token} connectionId={selected} canSend={canCompose} available={Boolean(current?.available)&&!unavailable} name={current?.memberName||'your connection'} onSent={()=>{void history('latest');void loadList();}}/></Suspense>
</details>}
 <button className="outline-button" onClick={()=>window.dispatchEvent(new CustomEvent('solace-open-journey',{detail:selected}))}>Our connection journey</button><details className="inbox-safety"><summary><ShieldCheck size={15}/>Conversation safety</summary><p>No emergency response is dispatched by these controls.</p><form onSubmit={safety}><label>Action<select name="operation" value={safetyOperation} onChange={e=>setSafetyOperation(e.target.value)}><option value="report">Report a concern</option><option value="block">Block & close connection</option><option value="close">End connection</option></select></label>{safetyOperation==='report'&&<><label>Report reason<select name="reason"><option value="harassment">Harassment or disrespect</option><option value="impersonation">Suspected impersonation</option><option value="romance-scam">Suspected romance scam</option><option value="financial-solicitation">Financial solicitation</option><option value="inappropriate-content">Inappropriate content</option><option value="other">Other concern</option></select></label><label>Report details<textarea name="details" maxLength={2000}/></label><label className="safety-checkbox"><input type="checkbox" name="block" defaultChecked/>Also block when reporting</label></>}<p>Blocking or ending closes this connection permanently. Unblocking does not restore it.</p><button className="outline-button" disabled={sending}>Confirm safety action</button></form></details></> }</div></div></section>;
}

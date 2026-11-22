import {MediaReview} from './MediaReview';
import {ErasureReview} from './ErasureReview';
import {lazy,Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {ShieldCheck,Headphones,RefreshCw} from 'lucide-react';
import {api,ApiError} from './api';
import {SupportThread,type SupportTicket} from './SupportThread';
import {SupportKnowledge} from './SupportKnowledge';
import './operations.css';
const ReferralRewardReview=lazy(()=>import('./ReferralRewardReview').then(m=>({default:m.ReferralRewardReview})));
const FraudReview=lazy(()=>import('./FraudReview').then(m=>({default:m.FraudReview})));
const NotificationDeliveryReview=lazy(()=>import('./NotificationDelivery').then(m=>({default:m.NotificationDeliveryReview})));
const ChatPhotoReview=lazy(()=>import('./ChatPhotos').then(m=>({default:m.ChatPhotoReview})));
const VoiceReview=lazy(()=>import('./VoiceMessages').then(m=>({default:m.VoiceReview})));
const ModerationReview=lazy(()=>import('./Moderation').then(m=>({default:m.ModerationReview})));
const BillingReview=lazy(()=>import('./Billing').then(m=>({default:m.BillingReview})));
const IdentityReview=lazy(()=>import('./IdentityVerification').then(m=>({default:m.IdentityReview})));
type RecordRow={id:string;subject:string;reporter?:string;reason?:string;details?:string;body?:string;status:string;reply?:string;version:number;created_at:string;assigned_to:string;priority:string;escalated:number};
type Audit={id:number;actor:string;role:string;event:string;reference:string;note:string;created_at:string};
type SupportFilters={q:string;status:string;category:string;assignment:string;priority:string};
const defaultFilters:SupportFilters={q:'',status:'all',category:'all',assignment:'all',priority:'all'};
export function Operations({token,staff=false}:{token:string;staff?:boolean}){
 const [moderationReport,setModerationReport]=useState('');
 const [account,setAccount]=useState(''),[reviewers,setReviewers]=useState<{account:string;role:string}[]>([]),[filter,setFilter]=useState('all');
 const [role,setRole]=useState(''),[tab,setTab]=useState('reports'),[rows,setRows]=useState<RecordRow[]>([]),[audit,setAudit]=useState<Audit[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState<RecordRow|null>(null);
 const [ticketFilters,setTicketFilters]=useState(defaultFilters),[cursor,setCursor]=useState<string|null>(null);
 const listGeneration=useRef(0);
 const supportForm=useRef<HTMLFormElement>(null);
 function openContact(category:string,subject:string){
  const form=supportForm.current;
  if(!form)return;
  const categoryInput=form.elements.namedItem('category') as HTMLSelectElement;
  const subjectInput=form.elements.namedItem('subject') as HTMLInputElement;
  const message=form.elements.namedItem('body') as HTMLTextAreaElement;
  if(!subjectInput.value.trim()&&!message.value.trim()){
   categoryInput.value=category;
   subjectInput.value=subject.slice(0,120);
  }
  message.focus();
 }
 const supportView=!staff||tab==='tickets';
 useEffect(()=>{let alive=true;setRole('');setRows([]);setError('');if(staff)api<{role:string;account:string}>('relationships/staff/me',token).then(r=>{if(alive){setRole(r.role);setAccount(r.account);setTab(r.role==='support'?'tickets':'reports');}}).catch(e=>{if(alive)setError(e instanceof ApiError&&e.status===403&&!e.message.includes('MFA')?'This workspace is restricted to staff assigned by a server operator.':e.message);});return()=>{alive=false;};},[token,staff]);
 async function load(reopen?:RecordRow,before?:string,filters=ticketFilters){
  const request=++listGeneration.current;
  if(staff&&['fraud','referralRewards','delivery','chatPhotos','voice','privacy','photos','videos','profileVoice','moderation','identity','billing'].includes(tab)){
   setBusy(false);
   return;
  }
  setBusy(true);setError('');
  if(!before){setRows([]);setCursor(null);setSelected(null);}
  try{
   if(staff&&tab==='audit'){
    const activity=await api<Audit[]>('relationships/staff/audit',token);
    if(request===listGeneration.current)setAudit(activity);
    return;
   }
   if(supportView){
    const {q,status,category,assignment,priority}=filters;
    const result=await api<{items:RecordRow[];nextCursor:string|null}>(
     `relationships/${staff?'staff':'support'}/tickets/search`,token,
     {method:'POST',body:{q,status,category,...(staff?{assignment,priority}:{}),...(before?{before}:{})}},
    );
    if(request!==listGeneration.current)return;
    setRows(current=>before?[...current,...result.items]:result.items);
    setCursor(result.nextCursor);
    if(reopen)setSelected(result.items.find(row=>row.id===reopen.id)??reopen);
   }else{
    const data=await api<RecordRow[]>(`relationships/staff/${tab}`,token);
    if(request!==listGeneration.current)return;
    setRows(data);
   }
   if(staff&&!before){
    const people=await api<{account:string;role:string}[]>(`relationships/staff/reviewers?kind=${tab}`,token);
    if(request===listGeneration.current)setReviewers(people);
   }
  }catch(e){if(request===listGeneration.current)setError(e instanceof Error?e.message:'Unable to load records');}
  finally{if(request===listGeneration.current)setBusy(false);}
 }
 useEffect(()=>{
  if(!staff||role)void load();
  return ()=>{listGeneration.current++;};
 },[token,staff,role,tab]);
 async function create(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget,f=new FormData(form);setBusy(true);setError('');setNotice('');try{const r=await api<{id:string}>('relationships/support/tickets',token,{method:'POST',body:{category:f.get('category'),subject:f.get('subject'),body:f.get('body')}});form.reset();await load();setNotice(`Ticket stored. Reference ${r.id.slice(0,8)}. Check Support or Notifications for updates. No response time is promised.`);}catch(e){setError(e instanceof Error?e.message:'Unable to create ticket');}finally{setBusy(false);}}
 async function update(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!selected)return;const f=new FormData(e.currentTarget);setBusy(true);setError('');setNotice('');try{const updated=await api<{status:string;version:number}>(`relationships/staff/${tab}/${selected.id}`,token,{method:'PATCH',body:{version:selected.version,status:f.get('status'),note:f.get('note')}});await load(tab==='tickets'?{...selected,...updated}:undefined);setNotice('Update saved with an audit record.');}catch(e){setError(e instanceof Error?e.message:'Unable to save');}finally{setBusy(false);}}
 async function workflow(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!selected)return;const f=new FormData(e.currentTarget);setBusy(true);setError('');setNotice('');try{const route={assignedTo:String(f.get('assignee')??''),priority:String(f.get('priority')??''),escalated:f.get('escalated')==='on'};const {version}=await api<{version:number}>(`relationships/staff/${tab}/${selected.id}/workflow`,token,{method:'PATCH',body:{version:selected.version,...route,note:f.get('note')}});await load(tab==='tickets'?{...selected,version,assigned_to:route.assignedTo,priority:route.priority,escalated:Number(route.escalated)}:undefined);setNotice('Case routing saved. Escalation is an internal flag; no emergency response is dispatched.');}catch(e){setError(e instanceof Error?e.message:'Unable to route case');}finally{setBusy(false);}}
 function refreshTicket(ticket:SupportTicket){
  const revise=(row:RecordRow)=>row.id===ticket.id&&row.version<=ticket.version?{...row,status:ticket.status,version:ticket.version}:row;
  setRows(current=>current.map(revise));
  setSelected(current=>current&&revise(current));
 }
 function applyFilters(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const form=new FormData(event.currentTarget);
  const choice=(key:keyof SupportFilters)=>String(form.get(key)??defaultFilters[key]);
  const filters={q:choice('q'),status:choice('status'),category:choice('category'),assignment:choice('assignment'),priority:choice('priority')};
  setTicketFilters(filters);
  void load(undefined,undefined,filters);
 }
 const visible=rows.filter(r=>supportView||filter==='all'||filter==='mine'&&r.assigned_to===account||filter==='unassigned'&&!r.assigned_to||filter==='escalated'&&Boolean(r.escalated));
 return <section className="operations" id={staff?'account-operations':'account-support'}><div className="section-heading"><div><p className="eyebrow">{staff?'SOLACE OPERATIONS':'A LITTLE HELP, WHEN YOU NEED IT'}</p><h2>{staff?'Trust, with accountability.':'We’re here to listen.'}</h2></div>{(!staff||role)&&(!staff||tab!=='delivery'&&tab!=='fraud'&&tab!=='referralRewards')&&<button className="outline-button" disabled={busy} onClick={()=>void load()}><RefreshCw size={15}/>Refresh</button>}</div><div className="operations-banner">{staff?<ShieldCheck size={26}/>:<Headphones size={26}/>}<div><h3>{staff?role?role.replaceAll('_',' '):'Restricted staff workspace':'Your support space'}</h3><p>{staff?'Review reports and support requests with recorded decisions. Account enforcement and independent appeals are available in Decisions & appeals. Emergency response is not provided here.':'This local pilot stores your request for an authorized operator to review. It is not monitored as an emergency service. Avoid including passwords, identity documents or payment details.'}</p></div></div>
 {error&&<p role="alert" className="account-error">{error}</p>}{notice&&<p role="status" className="account-notice">{notice}</p>}
 {staff&&role&&<nav className="account-shortcuts" aria-label="Operations sections">{(role==='support'?['tickets','billing','delivery']:role==='security'?['reports','photos','videos','profileVoice','chatPhotos','voice','moderation','fraud','referralRewards','identity']:role==='global_admin'?['reports','tickets','photos','videos','profileVoice','chatPhotos','voice','moderation','fraud','referralRewards','identity','billing','delivery','audit','privacy']:['reports','tickets','photos','videos','profileVoice','chatPhotos','voice','moderation','fraud','referralRewards','identity','billing','delivery']).map(t=><button key={t} className={tab===t?'active':''} onClick={()=>{setTab(t);setNotice('');setRows([]);setSelected(null);setFilter('all');}}>{t==='fraud'?'Fraud review':t==='referralRewards'?'Referral rewards':t==='delivery'?'Notification delivery':t==='chatPhotos'?'Conversation photos':t==='voice'?'Voice review':t==='billing'?'Billing reconciliation':t==='identity'?'Identity review':t==='moderation'?'Decisions & appeals':t==='reports'?'Report queue':t==='tickets'?'Support inbox':t==='privacy'?'Account deletion':t==='photos'?'Photo review':t==='videos'?'Video review':t==='profileVoice'?'Voice introductions':'Audit trail'}</button>)}</nav>}
 {staff&&role&&tab==='reports'&&<nav className="workflow-filters" aria-label="Case filters">{['all','mine','unassigned','escalated'].map(f=><button className={'outline-button '+(filter===f?'active':'')} key={f} onClick={()=>setFilter(f)}>{f==='all'?'All cases':f==='mine'?'Assigned to me':f==='unassigned'?'Unassigned':'Escalated'}</button>)}</nav>}
 {!staff&&<SupportKnowledge onContact={openContact}/>}
 {!staff&&<div className="account-panel"><h3>Open a support request</h3><form ref={supportForm} onSubmit={create}><label>Category<select name="category"><option value="account">Account</option><option value="billing">Billing</option><option value="technical">Technical</option><option value="safety">Safety concern</option><option value="other">Other</option></select></label><label>Subject<input name="subject" minLength={3} maxLength={120} required/></label><label>How can we help?<textarea name="body" minLength={10} maxLength={2000} required/></label><button className="primary-button" disabled={busy}>Send support request</button></form></div>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='fraud'&&<Suspense fallback={<p role="status">Opening fraud review…</p>}><FraudReview token={token} onOpenReport={reference=>{setModerationReport(reference);setTab('moderation');}} onOpenIdentity={()=>setTab('identity')}/></Suspense>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='referralRewards'&&<Suspense fallback={<p role="status">Opening referral rewards…</p>}><ReferralRewardReview key={token} token={token} role={role}/></Suspense>}
 {staff&&['global_admin','admin','support'].includes(role)&&tab==='delivery'&&<Suspense fallback={<p role="status">Opening delivery operations…</p>}><NotificationDeliveryReview token={token}/></Suspense>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='chatPhotos'&&<Suspense fallback={<p role="status">Opening conversation photo review…</p>}><ChatPhotoReview token={token}/></Suspense>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='voice'&&<Suspense fallback={<p role="status">Opening voice review…</p>}><VoiceReview token={token}/></Suspense>}
 {staff&&['global_admin','admin','support'].includes(role)&&tab==='billing'&&<Suspense fallback={<p role="status">Opening billing reconciliation…</p>}><BillingReview token={token} role={role}/></Suspense>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='identity'&&<Suspense fallback={<p role="status">Opening identity review…</p>}><IdentityReview token={token}/></Suspense>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='moderation'&&<Suspense fallback={<p role="status">Opening decisions…</p>}><ModerationReview token={token} account={account} role={role} reportId={moderationReport}/></Suspense>}
 {staff&&role==='global_admin'&&tab==='privacy'&&<ErasureReview token={token}/>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='photos'&&<MediaReview token={token}/>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='videos'&&<MediaReview token={token} kind="video"/>}
 {staff&&['global_admin','admin','security'].includes(role)&&tab==='profileVoice'&&<MediaReview key='voice' token={token} kind='voice'/>}
 {(!staff||role)&&tab!=='delivery'&&tab!=='fraud'&&tab!=='referralRewards'&&tab!=='chatPhotos'&&tab!=='voice'&&tab!=='privacy'&&tab!=='photos'&&tab!=='videos'&&tab!=='profileVoice'&&tab!=='moderation'&&tab!=='identity'&&tab!=='billing'&&
 <div className="operations-layout">
  <div className="operations-list">
   {tab==='audit'&&staff?audit.map(a=><article className="account-panel" key={a.id}><strong>{a.event}</strong><p>{a.note||'Queue access recorded'}</p><small>{a.role} · {a.actor} · {new Date(a.created_at).toLocaleString()}</small><small>Reference {a.reference}</small></article>):<>
    <h3>{staff?tab==='reports'?'Member concerns':'Support requests':'Your requests'}</h3>
    {supportView&&<form className="support-filters" aria-label="Filter support requests" onSubmit={applyFilters}>
     <label>Find a request<input name="q" type="search" maxLength={120} defaultValue={ticketFilters.q} placeholder="Subject or reference"/></label>
     <label>Status<select name="status" defaultValue={ticketFilters.status}><option value="all">All statuses</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></label>
     <label>Category<select name="category" defaultValue={ticketFilters.category}><option value="all">All categories</option><option value="account">Account</option><option value="billing">Billing</option><option value="technical">Technical</option><option value="safety">Safety concern</option><option value="other">Other</option></select></label>
     {staff&&<>
      <label>Assignment<select name="assignment" defaultValue={ticketFilters.assignment}><option value="all">All assignments</option><option value="mine">Assigned to me</option><option value="unassigned">Unassigned</option><option value="escalated">Escalated</option></select></label>
      <label>Priority<select name="priority" defaultValue={ticketFilters.priority}><option value="all">All priorities</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
     </>}
     <button className="outline-button" disabled={busy}>Apply filters</button>
    </form>}
    {!visible.length&&<p className="form-caption" role="status">{busy?'Loading…':supportView?'No requests match these filters.':'No records yet.'}</p>}
    {visible.map(r=><article className="account-panel" key={r.id}>
     <div className="operations-row"><strong>{r.reason?.replaceAll('-',' ')||r.subject}</strong><span className="status-pill">{r.status.replaceAll('_',' ')}</span></div>
     <small>Reference {r.id.slice(0,8)} · {new Date(r.created_at).toLocaleDateString()}</small>
     {staff&&<div className="workflow-meta"><span className="status-pill">{r.priority}</span>{Boolean(r.escalated)&&<span className="status-pill">Escalated</span>}<span className="status-pill">{r.assigned_to===account?'Assigned to you':r.assigned_to?'Assigned: '+r.assigned_to.slice(0,8):'Unassigned'}</span></div>}
     {!supportView&&<p className="operations-copy">{r.details||'No further details provided.'}</p>}
     {r.reporter&&<small>Reporter {r.reporter} · Subject {r.subject}</small>}
     <button className="outline-button" disabled={busy} onClick={()=>{setSelected(r);setNotice('');}}>{staff&&tab==='reports'?'Review record':'Open conversation'}</button>
    </article>)}
    {supportView&&cursor&&<button className="outline-button" disabled={busy} onClick={()=>void load(undefined,cursor)}>Load older requests</button>}
   </>}
  </div>
  {!staff&&selected&&<div className="account-panel support-thread-panel" key={selected.id}>
   <SupportThread key={token} token={token} ticketId={selected.id} staff={false} onChanged={refreshTicket}/>
   <button type="button" className="outline-button" onClick={()=>setSelected(null)}>Close conversation</button>
  </div>}
  {staff&&selected&&<div className={'account-panel operations-review'+(tab==='tickets'?' support-thread-panel':'')} key={selected.id}>
   <h3>Review {selected.id.slice(0,8)}</h3>
   {tab==='tickets'&&<SupportThread key={token} token={token} ticketId={selected.id} staff onChanged={refreshTicket}/>}
   {tab==='reports'&&<button className="outline-button" disabled={busy} onClick={()=>{setModerationReport(selected.id);setTab('moderation');setSelected(null);}}>Account enforcement</button>}
   <form onSubmit={update}>
    <label>Status<select name="status" defaultValue={selected.status}>{(tab==='reports'?['received','reviewing','resolved','dismissed']:['open','in_progress','resolved']).map(s=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label>
    <label>Internal decision note<textarea name="note" required minLength={5} maxLength={1000}/></label>
    <p className="form-caption">{tab==='reports'?'Use Decisions & appeals to warn, suspend or ban the reported member. Notes stay in the staff audit trail.':'Use the conversation to reply to the member. Notes stay in the staff audit trail.'}</p>
    <button className="primary-button" disabled={busy}>Save review</button>
    <button type="button" className="outline-button" onClick={()=>setSelected(null)}>{tab==='tickets'?'Close conversation':'Cancel'}</button>
   </form>
   <form className="workflow-form" onSubmit={workflow}><h3>Assignment & escalation</h3><label>Assign reviewer<select name="assignee" defaultValue={selected.assigned_to}><option value="">Unassigned</option>{reviewers.map(r=><option key={r.account} value={r.account} disabled={!['global_admin','admin'].includes(role)&&r.account!==account}>{r.account===account?'Me':r.account.slice(0,12)} · {r.role.replaceAll('_',' ')}</option>)}</select></label><label>Priority<select name="priority" defaultValue={selected.priority}><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label className="safety-checkbox"><input type="checkbox" name="escalated" defaultChecked={Boolean(selected.escalated)}/>Flag for internal escalation</label><label>Routing note<textarea name="note" required minLength={5} maxLength={1000}/></label><p className="form-caption">Support and Security reviewers can claim unassigned cases or release their own. Only Admins can reassign other reviewers. Escalation does not send an emergency alert.</p><button className="primary-button" disabled={busy}>Save case routing</button></form>
  </div>}
 </div>}
 </section>;
}

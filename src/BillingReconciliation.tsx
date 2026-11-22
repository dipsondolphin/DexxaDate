import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {Download,FileText,RefreshCw,Search} from 'lucide-react';
import {api} from './api';

type Order={id:string;provider:string;mode:string;plan:string;cycle:string;billingMode:string;quotedAmount:number;currency:string;status:string;riskState:string;createdAt:string;updatedAt:string};
type OrderPage={items:Order[];nextCursor:string|null};
type Detail={order:Order;payments:{id:string;amount:number;currency:string;paidAt:string;status:string}[];events:{event:string;at:string}[];morePayments:boolean;moreEvents:boolean};
type Export={filename:string;rowCount:number;csv:string};
type Mode='live'|'test';
const path='membership/billing/staff/';
const providers=['Stripe','Paystack','Flutterwave'];
const status=(value:string)=>({needs_review:'Needs review',review:'Under review',test_paid:'Test payment verified',paid:'Payment recorded'}[value]||value.replaceAll('_',' '));
const utc=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
const date=(value:string)=>utc.format(new Date(value))+' UTC';
const money=(amount:number,currency:string)=>currency+' '+(amount/100).toFixed(2);
const events:Record<string,string>={
 'billing.consent_recorded':'Checkout consent recorded',
 'payment.recorded':'Payment verified',
 'payment.financial_review':'Financial hold placed',
 'subscription.cancel_requested':'Renewal cancellation requested',
 'checkout.closed':'Checkout closed',
 'billing.staff_retry':'Staff queued a provider check',
};

function ReconciliationExport({token,mode,provider}:{token:string;mode:Mode;provider:string}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [result,setResult]=useState<Export|null>(null),[file,setFile]=useState<{result:Export;url:string}|null>(null);
 const started=useRef(false);
 useEffect(()=>{
  if(!result){setFile(null);return;}
  const url=URL.createObjectURL(new Blob([result.csv],{type:'text/csv;charset=utf-8'}));
  setFile({result,url});
  return()=>URL.revokeObjectURL(url);
 },[result]);
 async function prepare(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(started.current)return;
  const form=event.currentTarget,fields=new FormData(form);
  const {elements}=form;
  started.current=true;setBusy(true);setError('');setResult(null);
  try{
   setResult(await api<Export>(path+'export',token,{method:'POST',body:{
    mode,provider,from:fields.get('from'),to:fields.get('to'),password:fields.get('password'),code:fields.get('code'),
   }}));
  }catch(cause){setError(cause instanceof Error?cause.message:'The export could not be prepared.');}
  finally{
   (elements.namedItem('password') as HTMLInputElement).value='';
   (elements.namedItem('code') as HTMLInputElement).value='';
   started.current=false;setBusy(false);
  }
 }
 return <details className="billing-export">
  <summary><Download size={16}/>Export payment records</summary>
  <p className="form-caption">{mode==='live'?'Live':'Test'} payments · {provider||'All providers'} · Up to 31 days in UTC. Includes recorded payment amounts and references. Payouts and fees come from the provider report.</p>
  {error&&<p role="alert" className="account-error">{error}</p>}
  <form className="billing-filters" onSubmit={prepare}>
   <label>From (UTC)<input name="from" type="date" required disabled={busy} onChange={()=>setResult(null)}/></label>
   <label>Through (UTC)<input name="to" type="date" required disabled={busy} onChange={()=>setResult(null)}/></label>
   <label>Current password<input name="password" type="password" autoComplete="current-password" required minLength={12} maxLength={128} disabled={busy}/></label>
   <label>Fresh authenticator code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6} disabled={busy}/></label>
   <button className="outline-button" disabled={busy}>{busy?'Preparing…':'Prepare CSV'}</button>
  </form>
  {result&&file?.result===result&&<div className="billing-actions"><a className="billing-record-download" href={file.url} download={result.filename}><Download size={15}/>Save CSV ({result.rowCount} {result.rowCount===1?'record':'records'})</a></div>}
 </details>;
}

export function BillingReconciliation({token,admin}:{token:string;admin:boolean}){
 const [mode,setMode]=useState<Mode>('live'),[provider,setProvider]=useState(''),[view,setView]=useState('review');
 const [page,setPage]=useState<OrderPage|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [reference,setReference]=useState(''),[detail,setDetail]=useState<Detail|null>(null),[looking,setLooking]=useState(false),[lookupError,setLookupError]=useState('');
 const request=useRef(0),lookup=useRef(0),detailRegion=useRef<HTMLElement>(null);
 const load=useCallback(async(before?:string)=>{
  const current=++request.current;
  if(!before)setPage(null);
  setLoading(true);setError('');
  const filters=new URLSearchParams({mode,provider,view});
  if(before)filters.set('before',before);
  try{
   const result=await api<OrderPage>(path+'orders?'+filters,token);
   if(current===request.current)setPage(previous=>({...result,items:before&&previous?[...previous.items,...result.items]:result.items}));
  }catch(cause){if(current===request.current)setError(cause instanceof Error?cause.message:'Payment orders could not be loaded.');}
  finally{if(current===request.current)setLoading(false);}
 },[token,mode,provider,view]);
 useEffect(()=>{void load();return()=>{request.current++;};},[load]);
 useEffect(()=>()=>{lookup.current++;},[token]);
 useEffect(()=>{if(detail)detailRegion.current?.focus();},[detail]);

 async function find(value:string){
  const id=value.trim().toLowerCase();
  const current=++lookup.current;
  setReference(id);setDetail(null);setLookupError('');setLooking(true);
  try{
   const result=await api<Detail>(path+'orders/'+encodeURIComponent(id),token);
   if(current===lookup.current)setDetail(result);
  }catch(cause){if(current===lookup.current)setLookupError(cause instanceof Error?cause.message:'The order could not be opened.');}
  finally{if(current===lookup.current)setLooking(false);}
 }
 function clearLookup(){
  lookup.current++;
  setReference('');setDetail(null);setLookupError('');setLooking(false);
 }

 return <div>
  <form className="billing-lookup" onSubmit={event=>{event.preventDefault();void find(reference);}}>
   <label>Checkout reference<input value={reference} onChange={event=>setReference(event.target.value)} autoComplete="off" maxLength={36} required pattern="[0-9A-Fa-f]{8}([\\-][0-9A-Fa-f]{4}){3}[\\-][0-9A-Fa-f]{12}" placeholder="Paste a Solace checkout reference"/></label>
   <button className="outline-button" disabled={looking}><Search size={16}/>{looking?'Finding…':'Find checkout'}</button>
   {(detail||lookupError)&&<button type="button" className="outline-button" onClick={clearLookup}>Clear</button>}
  </form>
  {lookupError&&<p className="account-error" role="alert">{lookupError}</p>}
  {detail&&<article className="billing-record billing-detail" aria-label="Checkout details" ref={detailRegion} tabIndex={-1}>
   <div className="billing-record-title"><h3>Checkout details</h3><span className="billing-pill">{detail.order.mode==='test'?'Test':'Live'} · {status(detail.order.status)}</span></div>
   <p>{detail.order.id}</p>
   <p>{providers.find(name=>name.toLowerCase()===detail.order.provider)} · {detail.order.plan} · {money(detail.order.quotedAmount,detail.order.currency)} quoted</p>
   {detail.order.riskState&&<p className="billing-sandbox">Financial hold: {status(detail.order.riskState)}.</p>}
   <div className="billing-detail-grid">
    <div><h4>Payment records</h4>
     {detail.payments.length?<ul>{detail.payments.map(payment=><li key={payment.id}><strong>{money(payment.amount,payment.currency)}</strong> · {status(payment.status)}<small>{date(payment.paidAt)}</small></li>)}</ul>:<p>No payment has been recorded for this checkout.</p>}
     {detail.morePayments&&<small>Showing the latest 10 payment records.</small>}
    </div>
    <div><h4>Recent activity</h4>
     {detail.events.length?<ul>{detail.events.map((event,index)=><li key={event.at+event.event+index}>{events[event.event]||event.event}<small>{date(event.at)}</small></li>)}</ul>:<p>No billing activity has been recorded.</p>}
     {detail.moreEvents&&<small>Showing the latest 20 events.</small>}
    </div>
   </div>
  </article>}

  <div className="billing-filters" aria-label="Payment filters">
   <label>Mode<select value={mode} onChange={event=>setMode(event.target.value as Mode)}><option value="live">Live payments</option><option value="test">Test payments</option></select></label>
   <label>Provider<select value={provider} onChange={event=>setProvider(event.target.value)}><option value="">All providers</option>{providers.map(name=><option key={name} value={name.toLowerCase()}>{name}</option>)}</select></label>
   <label>Orders<select value={view} onChange={event=>setView(event.target.value)}><option value="review">Needs review</option><option value="all">All orders</option></select></label>
   <button className="outline-button" disabled={loading} onClick={()=>{void load();}}><RefreshCw size={16}/>Refresh orders</button>
  </div>
  {admin&&<ReconciliationExport key={mode+provider} token={token} mode={mode} provider={provider}/>}
  {error&&<p role="alert" className="account-error">{error}</p>}
  {loading&&!page&&<p className="form-caption" role="status">Loading payment orders…</p>}
  {page&&!page.items.length&&<div className="billing-empty"><FileText/><h3>No {mode} orders {view==='review'?'need review':'match these filters'}</h3></div>}
  {page?.items.map(order=><article className="billing-record" key={order.id}>
   <div className="billing-record-title"><strong>{order.provider} · {order.plan}</strong><span className="billing-pill">{status(order.status)}</span></div>
   <p>{money(order.quotedAmount,order.currency)} quoted · {date(order.createdAt)}</p>
   {order.riskState&&<p className="billing-sandbox">Financial hold: {status(order.riskState)}.</p>}
   <small>{order.id}</small>
   <div className="billing-actions"><button className="outline-button" disabled={looking} onClick={()=>{void find(order.id);}}>View checkout</button></div>
  </article>)}
  {page?.nextCursor&&<button className="outline-button" disabled={loading} onClick={()=>{void load(page.nextCursor??undefined);}}>Earlier orders</button>}
 </div>;
}

import {DomainError} from './domain.mjs';
import {billingProviders} from './billing-domain.mjs';

const pageSize=20;
const exportLimit=1000;
const dayMs=86400000;
const orderRef=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const auditEvents=[
 'billing.consent_recorded','payment.recorded','payment.financial_review',
 'subscription.cancel_requested','checkout.closed','billing.staff_retry',
];

function selectMode(value){
 if(!['live','test'].includes(value))throw new DomainError(400,'Choose live or test records');
 return value;
}

function selectProvider(value){
 if(value!==''&&!billingProviders.includes(value))throw new DomainError(400,'Choose an approved payment provider');
 return value;
}

function utcDay(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new DomainError(400,'Choose a valid UTC date');
 const at=Date.parse(value+'T00:00:00.000Z');
 if(!Number.isFinite(at)||new Date(at).toISOString().slice(0,10)!==value)throw new DomainError(400,'Choose a valid UTC date');
 return at;
}

function csvCell(value){
 const text=String(value??'');
 // Quoting alone does not stop a spreadsheet from interpreting a formula.
 const literal=/^(?:\s*[=+\-@＝＋－＠]|[\t\r\n])/.test(text)?"'"+text:text;
 return '"'+literal.replaceAll('"','""')+'"';
}

function orderView(row){
 return {
  id:row.id,provider:row.provider,mode:row.mode,plan:row.plan,cycle:row.cycle,billingMode:row.billing_mode,
  quotedAmount:row.amount,currency:row.currency,status:row.status,riskState:row.risk_state,
  createdAt:row.created_at,updatedAt:row.updated_at,
 };
}

export function billingReconciliation(db,{audit}){
 function orders(query){
  const mode=selectMode(query.get('mode')??'live');
  const provider=selectProvider(query.get('provider')??'');
  const view=query.get('view')??'review';
  const before=query.get('before');
  if(!['review','all'].includes(view))throw new DomainError(400,'Choose a billing view');
  if(before!==null&&!/^[1-9]\d{0,14}$/.test(before))throw new DomainError(400,'Invalid billing cursor');
  const filters=['mode=?','rowid<?'];
  const params=[mode,before===null?Number.MAX_SAFE_INTEGER:Number(before)];
  if(provider){filters.push('provider=?');params.push(provider);}
  if(view==='review')filters.push("(risk_state<>'' OR status='needs_review')");
  const rows=db.prepare(`SELECT rowid AS cursor,id,provider,mode,plan,cycle,billing_mode,amount,currency,status,risk_state,created_at,updated_at
   FROM billing_orders WHERE ${filters.join(' AND ')} ORDER BY rowid DESC LIMIT ?`).all(...params,pageSize+1);
  return{items:rows.slice(0,pageSize).map(orderView),nextCursor:rows.length>pageSize?String(rows[pageSize-1].cursor):null};
 }

 function detail(id,actor){
  if(!orderRef.test(id))throw new DomainError(400,'Enter a valid Solace checkout reference');
  const row=db.prepare(`SELECT id,provider,mode,plan,cycle,billing_mode,amount,currency,status,risk_state,created_at,updated_at
   FROM billing_orders WHERE id=?`).get(id);
  if(!row)throw new DomainError(404,'Billing order not found');
  const payments=db.prepare(`SELECT p.id,p.amount,p.currency,p.paid_at AS paidAt,
   CASE WHEN p.status='paid' AND o.risk_state<>'' THEN 'review' ELSE p.status END AS status
   FROM billing_periods p JOIN billing_orders o ON o.id=p.order_id AND o.account=p.account AND o.mode=p.mode AND o.provider=p.provider
   WHERE p.order_id=? ORDER BY p.paid_at DESC,p.id DESC LIMIT 11`).all(id);
  const events=db.prepare(`SELECT event,created_at AS at FROM billing_audit
   WHERE order_id=? AND event IN (${auditEvents.map(()=>'?').join(',')}) ORDER BY id DESC LIMIT 21`).all(id,...auditEvents);
  audit(actor,id,actor,'billing.staff_order_viewed');
  return{order:orderView(row),payments:payments.slice(0,10),morePayments:payments.length>10,events:events.slice(0,20),moreEvents:events.length>20};
 }

 function exportCriteria(body){
  const {mode,provider='',from,to}=body;
  if(Object.keys(body).some(key=>!['mode','provider','from','to'].includes(key)))throw new DomainError(400,'Invalid export fields');
  selectMode(mode);
  selectProvider(provider);
  const first=utcDay(from),end=utcDay(to)+dayMs;
  if(end<=first||end-first>31*dayMs||new Date(end).getUTCFullYear()>9999)throw new DomainError(400,'Choose up to 31 consecutive UTC days');
  return{mode,provider,from,to,first,end};
 }

 function paymentExport({mode,provider,from,to,first,end},actor){
  const params=[mode,new Date(first).toISOString(),new Date(end).toISOString()];
  if(provider)params.push(provider);
  const rows=db.prepare(`SELECT p.paid_at,p.provider,p.mode,p.order_id,p.id AS payment_record,
   CASE WHEN p.provider_ref NOT GLOB '*[^A-Za-z0-9_-]*' AND length(p.provider_ref)<=128 THEN p.provider_ref ELSE '' END AS provider_ref,
   p.plan,p.amount,p.currency,CASE WHEN p.status='paid' AND o.risk_state<>'' THEN 'review' ELSE p.status END AS status
   FROM billing_periods p JOIN billing_orders o ON o.id=p.order_id AND o.account=p.account AND o.mode=p.mode AND o.provider=p.provider
   WHERE p.mode=? AND p.paid_at>=? AND p.paid_at<? ${provider?'AND p.provider=?':''}
   ORDER BY p.paid_at,p.id LIMIT ?`).all(...params,exportLimit+1);
  if(rows.length>exportLimit)throw new DomainError(409,'This range exceeds 1,000 payment records. Choose a shorter range or one provider');
  const header=['paid_at_utc','provider','mode','checkout_reference','payment_record','provider_payment_or_invoice_reference','plan','original_amount_minor','currency','record_status'];
  const csv=[header,...rows.map(row=>[
   row.paid_at,row.provider,row.mode,row.order_id,row.payment_record,row.provider_ref,
   row.plan,row.amount,row.currency,row.status,
  ])].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
  audit(actor,'',actor,'billing.staff_exported',JSON.stringify({mode,provider,from,to,count:rows.length}));
  return{filename:`solace-payments-${mode}-${from}-${to}.csv`,rowCount:rows.length,csv};
 }

 return{orders,detail,exportCriteria,paymentExport};
}

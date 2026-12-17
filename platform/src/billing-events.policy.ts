import { BillingEnvironment } from '@prisma/client';

export function billingEnvironment(): BillingEnvironment {
  const mode = process.env.BILLING_ENVIRONMENT;
  if (mode !== 'SANDBOX' && mode !== 'LIVE') throw Error('Billing environment is required');
  return mode;
}

export function dunningPolicy() {
  const hours=(process.env.BILLING_DUNNING_RETRY_HOURS ?? '').split(',').map(Number);
  const grace=Number(process.env.BILLING_DUNNING_GRACE_HOURS);
  if (!hours.length || hours.length>10 || hours.some((h,i)=>!Number.isSafeInteger(h)||h<1||(i>0&&h<=hours[i-1]))
      || !Number.isSafeInteger(grace) || grace<=hours[hours.length-1] || grace>24*60) {
    throw Error('Invalid dunning retry and grace settings');
  }
  return {hours,grace};
}

export function periodEnd(start:Date, months:number) {
  if (!Number.isInteger(months)||months<1||months>120) throw Error('Invalid subscription interval');
  const end=new Date(start);
  const day=end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth()+months+1,0);
  end.setUTCDate(Math.min(day,end.getUTCDate()));
  return end;
}

function object(v:unknown): Record<string,unknown> {
  return v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,unknown> : {};
}
function identifier(v:unknown) {
  if (typeof v==='number'&&Number.isSafeInteger(v)&&v>0) return String(v);
  if (typeof v==='string'&&v.length>0&&v.length<=200) return v;
  return undefined;
}

// Persist just the signed fields needed for reconciliation; re-fetch amounts and ownership separately.
export function eventEvidence(data:Record<string,unknown>) {
  const sub=object(data.subscription);
  const txn=object(data.transaction);
  return {
    id:identifier(data.id), domain:identifier(data.domain),
    reference:identifier(data.reference ?? data.tx_ref), transactionReference:identifier(txn.reference),
    subscriptionCode:identifier(data.subscriptionCode ?? data.subscription_code ?? sub.subscription_code),
    refundId:identifier(data.refundId),disputeId:identifier(data.disputeId),
    invoice:identifier(data.invoice_code), periodStart:identifier(data.period_start),
    periodEnd:identifier(data.period_end),
    amount:identifier(data.amount), paid:data.paid===true || data.paid===1,
    planCode:identifier(object(data.plan).plan_code), customerCode:identifier(object(data.customer).customer_code),
  };
}
export type Evidence=ReturnType<typeof eventEvidence>;

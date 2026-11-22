const labels={stripe:'Stripe',paystack:'Paystack',flutterwave:'Flutterwave'};

/** @param {{id:string,order_id:string,provider:string,mode:string,plan:string,amount:number,currency:string,starts_at:number,ends_at:number,status:string,paid_at:string}} receipt */
export function paymentRecordText(receipt){
 const amount=(receipt.amount/100).toFixed(2)+' '+receipt.currency;
 return ['Solace payment record',receipt.mode==='test'?'TEST PAYMENT — no real charge':'Payment record for your account','',
  'Record: '+receipt.id,'Checkout: '+receipt.order_id,'Provider: '+(labels[receipt.provider]||receipt.provider),'Plan: '+receipt.plan,
  'Amount: '+amount,'Status: '+(receipt.status==='review'?'under review':receipt.status),'Recorded payment time (UTC): '+new Date(receipt.paid_at).toISOString(),
  ...(receipt.status==='paid'?['Recorded period (UTC): '+new Date(receipt.starts_at).toISOString()+' to '+new Date(receipt.ends_at).toISOString()]:[]),
  '','This Solace payment record is not a tax invoice.',''].join('\n');
}

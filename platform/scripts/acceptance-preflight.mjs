import {isIP} from 'node:net';
const required = {
  'Public HTTPS staging': ['BILLING_STAGING_ORIGIN'],
  'Paystack sandbox': ['PAYSTACK_SECRET_KEY','PAYSTACK_CALLBACK_URL'],
  'Flutterwave sandbox': ['FLUTTERWAVE_SECRET_KEY','FLUTTERWAVE_WEBHOOK_HASH','FLUTTERWAVE_CALLBACK_URL'],
  'RevenueCat store testing': ['REVENUECAT_SECRET_KEY','REVENUECAT_WEBHOOK_AUTHORIZATION','REVENUECAT_WEBHOOK_SECRET','REVENUECAT_APP_IDS'],
  'Email delivery': ['BILLING_CUSTOMER_URL','BILLING_RESEND_KEY','BILLING_EMAIL_FROM'],
  'Firebase push': ['BILLING_FCM_PROJECT_ID'],
};
let pending=false;
for(const [name,fields] of Object.entries(required)){
  const missing=fields.filter(field=>!process.env[field]?.trim());
  console.log(name+' — '+(missing.length?'missing '+missing.join(', '):'values supplied, acceptance required'));
  pending ||= missing.length>0;
}
if(process.env.BILLING_STAGING_ORIGIN){
  try{
    const origin=new URL(process.env.BILLING_STAGING_ORIGIN);
    if(origin.protocol!=='https:'||origin.username||origin.password||origin.port||origin.pathname!=='/'||
      origin.search||origin.hash||isIP(origin.hostname.replace(/^\[|\]$/g,''))!==0||!origin.hostname.includes('.')||origin.hostname.endsWith('.local')||/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin.hostname))
      throw Error();
    console.log('Public origin format — passed');
  }catch{
    console.log('Public origin format — public HTTPS origin on port 443 required');
    pending=true;
  }
}
console.log('Provider and inbox acceptance requires the configured accounts and test participants.');
process.exitCode=pending?2:0;

import {createHmac,timingSafeEqual} from 'node:crypto';
import {DomainError} from './domain.mjs';

export function identityCredentials(mode, env) {
 const key=env.STRIPE_IDENTITY_SECRET_KEY||'',webhook=env.STRIPE_IDENTITY_WEBHOOK_SECRET||'';
 return {key,webhook,
  keyValid:['test','live'].includes(mode)&&new RegExp('^rk_'+mode+'_[A-Za-z0-9]{12,}$').test(key),
  webhookValid:/^whsec_[A-Za-z0-9_-]{12,}$/.test(webhook)};
}
export function identityConfig(env=process.env){
 const mode=env.IDENTITY_MODE||'off',fingerprintKey=env.IDENTITY_FINGERPRINT_KEY||'';
 const {key,webhook,keyValid,webhookValid}=identityCredentials(mode,env);
 let origin='';try{const u=new URL(env.IDENTITY_PUBLIC_URL||'');if(u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash)origin=u.origin;}catch{}
 const countries=(env.IDENTITY_COUNTRIES||'').split(',').map(v=>v.trim().toUpperCase()).filter(Boolean);
 const ready=keyValid&&webhookValid&&/^[a-f0-9]{64}$/i.test(fingerprintKey)&&origin&&countries.length>0&&countries.every(c=>/^[A-Z]{2}$/.test(c))&&(mode!=='live'||env.IDENTITY_LIVE_ENABLED==='true');
 return{mode,ready:Boolean(ready),key,webhook,fingerprintKey,origin,countries:[...new Set(countries)]};
}
export function safeIdentityUrl(value){try{const u=new URL(value);if(u.protocol==='https:'&&u.hostname==='verify.stripe.com'&&!u.username&&!u.password&&u.port===''&&u.pathname.startsWith('/start/'))return u.href;}catch{}throw new DomainError(503,'Verification link could not be validated');}
export function stripeIdentity(config,{fetcher=fetch}={}){
 async function request(path,{method='GET',body,idempotency}={}){
  if(!config.ready)throw new DomainError(503,'Identity provider is not activated');
  let response;
  try{response=await fetcher('https://api.stripe.com/v1/identity/'+path,{method,redirect:'error',headers:{Authorization:'Bearer '+config.key,'Stripe-Version':'2026-10-28.endive',...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{}),...(idempotency?{'Idempotency-Key':idempotency}:{})},body,signal:AbortSignal.timeout(2200)});}catch{throw new DomainError(503,'Identity provider is temporarily unavailable');}
  if(!response.ok){await response.body?.cancel();throw new DomainError(503,'Identity provider request could not be completed');}
  const reader=response.body.getReader();let size=0;const chunks=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>262144)throw Error();chunks.push(Buffer.from(value));}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{await reader.cancel().catch(()=>{});throw new DomainError(503,'Identity provider returned an invalid response');}
 }
 const id=value=>{if(typeof value!=='string'||!/^vs_[A-Za-z0-9]{8,128}$/.test(value))throw new DomainError(503,'Invalid provider session reference');return value;};
 return{
  create(attempt){const body=new URLSearchParams({type:'document',client_reference_id:attempt.account,'metadata[solace_attempt]':attempt.id,'options[document][require_matching_selfie]':'true','options[document][require_live_capture]':'true',return_url:config.origin+'/#identity-return'});return request('verification_sessions',{method:'POST',body,idempotency:'solace-identity-'+attempt.id});},
  retrieve(reference){const q=new URLSearchParams();for(const field of ['verified_outputs.dob','last_verification_report.document.number','last_verification_report.document.expiration_date'])q.append('expand[]',field);return request('verification_sessions/'+id(reference)+'?'+q);},
  redact(reference,attempt){return request('verification_sessions/'+id(reference)+'/redact',{method:'POST',body:new URLSearchParams(),idempotency:'solace-identity-redact-'+attempt});},
  cancel(reference,attempt){return request('verification_sessions/'+id(reference)+'/cancel',{method:'POST',body:new URLSearchParams(),idempotency:'solace-identity-cancel-'+attempt});}
 };
}
export function verifyIdentityWebhook(raw,header,config,clock=Date.now()){
 if(!config.ready)throw new DomainError(503,'Identity webhook is not configured');
 if(typeof header!=='string'||header.length>4096)throw new DomainError(400,'Invalid webhook signature');
 const parts=header.split(',').map(s=>s.trim().split('=')),timestamps=parts.filter(p=>p[0]==='t');
 if(timestamps.length!==1||!/^\d{10}$/.test(timestamps[0][1])||Math.abs(Math.floor(clock/1000)-Number(timestamps[0][1]))>300)throw new DomainError(400,'Invalid webhook signature');
 const expected=createHmac('sha256',config.webhook).update(timestamps[0][1]+'.').update(raw).digest();
 if(!parts.some(([type,value])=>type==='v1'&&/^[a-f0-9]{64}$/i.test(value||'')&&timingSafeEqual(expected,Buffer.from(value,'hex'))))throw new DomainError(400,'Invalid webhook signature');
 let event;try{event=JSON.parse(raw.toString('utf8'));}catch{throw new DomainError(400,'Invalid webhook body');}
 if(!event||!/^evt_[A-Za-z0-9]{8,128}$/.test(event.id)||typeof event.type!=='string'||event.type.length>100||typeof event.livemode!=='boolean'||event.livemode!==(config.mode==='live'))throw new DomainError(400,'Webhook mode or event is invalid');
 return event;
}
function calendar(value){if(!value||!Number.isInteger(value.year)||value.year<1900||!Number.isInteger(value.month)||!Number.isInteger(value.day))return null;const d=new Date(Date.UTC(value.year,value.month-1,value.day));return d.getUTCFullYear()===value.year&&d.getUTCMonth()===value.month-1&&d.getUTCDate()===value.day?d:null;}
export function identityDecision(session,attempt,config,clock=Date.now()){
 if(session.id!==attempt.provider_session_id||session.object!=='identity.verification_session'||session.client_reference_id!==attempt.account||session.metadata?.solace_attempt!==attempt.id||session.livemode!==(attempt.mode==='live')||session.type!=='document')throw new DomainError(503,'Identity session binding could not be verified');
 if(session.redaction?.status==='redacted')return{status:'redacted',reason:'provider_redacted'};
 if(session.status!=='verified')return{status:['requires_input','processing','canceled'].includes(session.status)?session.status:'needs_review',reason:session.status==='requires_input'&&session.last_error?'verification_incomplete':''};
 const report=session.last_verification_report,doc=report?.document,options=session.options?.document;
 if(report?.object!=='identity.verification_report'||report.verification_session!==session.id||report.livemode!==session.livemode||doc?.status!=='verified'||report.selfie?.status!=='verified'||options?.require_matching_selfie!==true||options?.require_live_capture!==true)return{status:'needs_review',reason:'additional_review'};
 const dob=calendar(session.verified_outputs?.dob),today=new Date(clock);if(!dob||dob>today)return{status:'needs_review',reason:'age_unavailable'};
 const adultAt=new Date(Date.UTC(dob.getUTCFullYear()+18,dob.getUTCMonth(),dob.getUTCDate()));if(adultAt>today)return{status:'rejected',reason:'underage'};
 const expiration=doc.expiration_date==null?null:calendar(doc.expiration_date);if(doc.expiration_date!=null&&!expiration)return{status:'needs_review',reason:'document_expiry_unavailable'};
 if(expiration&&expiration.getTime()+86400000<=clock)return{status:'rejected',reason:'document_expired'};
 if(typeof doc.number!=='string'||!doc.number.trim()||doc.number.length>200||!['passport','driving_license','id_card'].includes(doc.type)||!config.countries.includes(doc.issuing_country))return{status:'needs_review',reason:'document_details_unavailable'};
 const canonical=doc.number.normalize('NFKC').replace(/[\s-]/g,'').toUpperCase();if(!canonical)return{status:'needs_review',reason:'document_details_unavailable'};
 const fingerprint=createHmac('sha256',Buffer.from(config.fingerprintKey,'hex')).update(JSON.stringify([doc.issuing_country,doc.type,canonical])).digest('hex');
 return{status:attempt.mode==='live'?'verified':'test_verified',reason:'',fingerprint,validUntil:Math.min(clock+365*86400000,expiration?expiration.getTime()+86400000:Infinity)};
}

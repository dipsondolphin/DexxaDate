import { createHmac, timingSafeEqual } from 'node:crypto';
import { providerJson } from './provider-json';

export type IdentityVendor = 'DOJAH' | 'SMILE_ID' | 'SUMSUB';
export interface IdentityInput {
  checkId:string; memberId:string; country:string; documentType:string;
  documentNumber?:string; selfie?:Buffer;
}
export interface IdentityResult {
  state:'IN_PROGRESS'|'PASSED'|'FAILED'|'NEEDS_REVIEW';
  reference:string; adult?:boolean; expiresAt?:Date; documentNumber?:string;
}
export interface IdVerificationProvider {
  readonly vendor:IdentityVendor;
  start(input:IdentityInput):Promise<{reference:string; token?:string; result?:IdentityResult}>;
  result(input:IdentityInput,reference:string):Promise<IdentityResult>;
}
// A timeout after submission is ambiguous: never silently submit a second paid ID check.
export class IdentityProviderError extends Error {
  constructor(readonly retryable=false, readonly ambiguous=false){super('Identity provider unavailable');}
}
export function adultOn(date:unknown,now=new Date()):boolean|undefined {
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return undefined;
  const d=new Date(date+'T00:00:00Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date||d>now||d.getUTCFullYear()<1900)return undefined;
  const anniversary=new Date(Date.UTC(d.getUTCFullYear()+18,d.getUTCMonth(),d.getUTCDate()));
  return anniversary<=now;
}
export function secureEqual(expected:string,actual:string){
  const a=Buffer.from(expected),b=Buffer.from(actual);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export function sumsubEvent(raw:Buffer,signature:string,algorithm:string){
  const key=process.env.SUMSUB_WEBHOOK_SECRET??'';
  if(key.length<24||algorithm!=='HMAC_SHA256_HEX'||!secureEqual(createHmac('sha256',key).update(raw).digest('hex'),signature))throw new IdentityProviderError();
  let data:any;
  try{data=JSON.parse(raw.toString('utf8'));}catch{throw new IdentityProviderError();}
  if(!data||typeof data.applicantId!=='string'||typeof data.externalUserId!=='string'||data.testMode===true&&process.env.TRUST_ENVIRONMENT==='LIVE')throw new IdentityProviderError();
  return {checkId:data.externalUserId,reference:data.applicantId,type:data.type,sandbox:data.testMode===true};
}
export function privateHttps(value:string,origins:string[]){
  const u=new URL(value);
  if(!origins.includes(u.origin)||u.username||u.password||u.hash||u.search||u.pathname!=='/')throw Error('Invalid provider origin');
  return u.origin;
}
export async function identityJson(url:string,init:RequestInit,mutates=false):Promise<any>{
  let response:Response;
  try{response=await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});}
  catch{throw new IdentityProviderError(true,mutates);}
  if(!response.ok){await response.body?.cancel();throw new IdentityProviderError(response.status===429||response.status>=500,mutates&&response.status>=500);}
  try{return await providerJson(response,262144);}catch{throw new IdentityProviderError(false,mutates);}
}
export function documentDigest(country:string,type:string,number:string){
  const key=process.env.TRUST_DOCUMENT_HASH_KEY??'';
  if(key.length<48)throw Error('Identity digest key is required');
  return createHmac('sha256',key).update(country+':'+type+':'+number.replace(/\s/g,'').toUpperCase()).digest();
}

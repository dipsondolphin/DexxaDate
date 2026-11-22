import {sign} from './runtime.mjs';
import {DomainError} from './domain.mjs';
export async function availableAccounts(ids,{verifiedOnly=false}={}){
 if(!ids.length)return new Set();
 try{const r=await fetch((process.env.AUTH_URL||'http://127.0.0.1:4101')+'/internal/relationship-status',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:'relationship-service',scope:'relationship-status'})},body:JSON.stringify({ids:[...new Set(ids)]}),signal:AbortSignal.timeout(1500)});if(!r.ok)throw Error();return new Set((await r.json()).filter(a=>!verifiedOnly||a.verified).map(a=>a.id));}catch{throw new DomainError(503,'Account availability cannot be checked. Try again.');}
}
export async function requireAvailable(account){if(!(await availableAccounts([account],{verifiedOnly:true})).has(account))throw new DomainError(403,'This member is unavailable for verified interaction');}

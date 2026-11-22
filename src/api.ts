export class ApiError extends Error{status:number;constructor(status:number,message:string){super(message);this.status=status;}}
export async function api<T>(path:string,token:string|null,options:{method?:string;body?:unknown;signal?:AbortSignal;timeoutMs?:number}={}):Promise<T>{
 let response:Response;
 const timeout=AbortSignal.timeout(options.timeoutMs??8000);
 try{response=await fetch('/api/'+path,{method:options.method||'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:options.body===undefined?undefined:JSON.stringify(options.body),signal:options.signal?AbortSignal.any([options.signal,timeout]):timeout});}
 catch{throw new ApiError(503,'Account services are unavailable. Please try again.');}
 const unreadable=Symbol();const data=await response.json().catch(()=>unreadable);
 if(response.status===401&&token)window.dispatchEvent(new CustomEvent('solace-session-invalid',{detail:token}));
 if(!response.ok)throw new ApiError(response.status,data?.error||'Request could not be completed.');
 if(data===unreadable)throw new ApiError(503,'The server response could not be confirmed.');
 return data as T;
}
export type Member={voice?:{id:string;duration:number}|null;video?:{id:string;width:number;height:number;duration:number;frameRate:number}|null;photos?:{id:string;width:number;height:number}[];id:string;name:string;bio:string;gender:string;verified:number;cursor?:string;saved?:boolean;details?:Record<string,string>;sharedFields?:string[];sharedGround?:{count:number;signals:{key:string;label:string;values:string[]}[]};completion?:{percent:number;completed:number;total:number;missing:string[];version:number}};
export type OwnProfile=Member & {familyName?:string;setupCountry?:string;isDraft?:boolean};
export type Connection={id:string;initiator:string;recipient:string;status:string;started:number};
export type Session={token:string;expiresIn:number;expiresAt?:number;identityVerification?:string;deviceRecognition?:'recognized'|'unrecognized'};

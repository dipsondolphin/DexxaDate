import {useEffect,useRef,useState} from 'react';
import {Ear} from 'lucide-react';
import './profile-voice.css';

const message=(cause:unknown)=>cause instanceof Error?cause.message:'Voice introduction unavailable.';

export function PrivateProfileVoice({token,id,duration,review=false}:{token:string;id:string;duration?:number;review?:boolean}){
 const [source,setSource]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState('');
 const url=useRef(''),request=useRef<AbortController|null>(null);
 function clear(){
  request.current?.abort();
  request.current=null;
  if(url.current)URL.revokeObjectURL(url.current);
  url.current='';
 }
 useEffect(()=>{
  setSource('');setError('');setLoading(false);
  return clear;
 },[token,id,review]);
 async function listen(){
  if(request.current)return;
  const abort=new AbortController();
  request.current=abort;
  setLoading(true);setError('');
  try{
   const response=await fetch(`/api/profiles/media/${review?'review/':''}${id}/content`,{
    headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(8000)]),
   });
   if(response.status===401)window.dispatchEvent(new CustomEvent('solace-session-invalid',{detail:token}));
   if(!response.ok||response.headers.get('content-type')!=='audio/mp4')throw Error('This voice introduction is unavailable.');
   const clip=await response.blob();
   if(!clip.size||clip.size>256000)throw Error('This voice introduction could not be played.');
   if(abort.signal.aborted)return;
   url.current=URL.createObjectURL(clip);setSource(url.current);
  }catch(cause){if(!abort.signal.aborted)setError(message(cause));}
  finally{if(request.current===abort){request.current=null;setLoading(false);}}
 }
 return <div className="profile-voice-player">
  {source?<><audio src={source} controls preload="metadata" controlsList="nodownload noremoteplayback" aria-label={review?'Submitted voice introduction':'Voice introduction'}/><button type="button" className="outline-button" onClick={()=>{clear();setSource('');}}>Close player</button></>:
   <button type="button" className="outline-button" disabled={loading} onClick={()=>{void listen();}}><Ear size={16}/>{loading?'Loading audio…':review?'Listen to submission':'Listen to voice introduction'}{!loading&&duration? ` · ${Math.ceil(duration)} sec`:''}</button>}
  {error&&<p className="account-error" role="alert">{error}</p>}
 </div>;
}


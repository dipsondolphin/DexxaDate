import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Eye,EyeOff,Mic,Square,Trash2} from 'lucide-react';
import {api,ApiError} from './api';
import {beginVoiceRecording,type VoiceRecording} from './voice-recording';
import {PrivateProfileVoice} from './PrivateProfileVoice';
import './profile-voice.css';

type VoiceItem={id:string;version:number;duration:number;bytes:number;status:string;published:boolean;reasonLabel:string};
type VoiceState={item:VoiceItem|null;canPublish:boolean;processingAvailable:boolean;noticeVersion:string;maxInputBytes:number};
const mimeTypes=['audio/webm','audio/ogg','audio/mp4','audio/wav','audio/x-wav'];
const message=(cause:unknown)=>cause instanceof Error?cause.message:'Voice introduction unavailable.';
const route='profiles/me/voice-introduction';

function LocalVoicePreview({clip}:{clip:Blob}){
 const [url,setUrl]=useState('');
 useEffect(()=>{
  const value=URL.createObjectURL(clip);setUrl(value);
  return()=>URL.revokeObjectURL(value);
 },[clip]);
 return url?<audio src={url} controls preload="metadata" aria-label="Preview your recording"/>:null;
}

export function ProfileVoice({token,saved}:{token:string;saved:boolean}){
 const [state,setState]=useState<VoiceState|null>(null),[clip,setClip]=useState<Blob|null>(null),[consent,setConsent]=useState(false);
 const [busy,setBusy]=useState(false),[capturing,setCapturing]=useState(false),[seconds,setSeconds]=useState(0);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const alive=useRef(false),locked=useRef(false),recording=useRef<VoiceRecording|null>(null),uploadId=useRef('');
 const controller=useRef<AbortController|null>(null),capturePending=useRef(false);
 useEffect(()=>{
  alive.current=true;
  void refresh();
  return()=>{alive.current=false;recording.current?.cancel();controller.current?.abort();};
 },[token]);
 async function refresh(){
  try{
   const result=await api<VoiceState>(route,token);
   if(alive.current){setState(result);setError('');}
  }catch(cause){if(alive.current)setError(message(cause));}
 }
 function choose(value:Blob|null){
  setClip(value);setConsent(false);setNotice('');
  uploadId.current=value?crypto.randomUUID():'';
 }
 async function record(){
  if(locked.current||capturePending.current)return;
  capturePending.current=true;
  setError('');setSeconds(0);setCapturing(true);
  try{
   const session=await beginVoiceRecording(setSeconds);
   if(!alive.current){session.cancel();return;}
   recording.current=session;
   const result=await session.done;
   if(!alive.current)return;
   if(result)choose(result);
  }catch(cause){if(alive.current)setError(message(cause));}
  finally{capturePending.current=false;recording.current=null;if(alive.current)setCapturing(false);}
 }
 async function upload(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!clip||!state||!consent||!saved||locked.current||capturing)return;
  const abort=new AbortController();
  controller.current=abort;
  locked.current=true;setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch('/api/'+route,{
    method:'POST',body:clip,headers:{Authorization:'Bearer '+token,'Content-Type':clip.type,
     'X-Upload-Id':uploadId.current,'X-Voice-Consent':state.noticeVersion},
    signal:AbortSignal.any([abort.signal,AbortSignal.timeout(32000)]),
   });
   if(response.status===401)window.dispatchEvent(new CustomEvent('solace-session-invalid',{detail:token}));
   const result=await response.json();
   if(!response.ok)throw new ApiError(response.status,result.error||'Upload could not be saved. Retry this recording.');
   if(!alive.current)return;
   setState(result);choose(null);setNotice('Voice introduction submitted for private review.');
  }catch(cause){if(alive.current)setError(message(cause));}
  finally{controller.current=null;locked.current=false;if(alive.current)setBusy(false);}
 }
 async function change(action:'sharing'|'remove'){
  if(!state?.item||locked.current)return;
  const item=state.item;
  locked.current=true;setBusy(true);setError('');setNotice('');
  try{
   await api(`profiles/me/media/${item.id}/${action}`,token,{method:'POST',body:{version:item.version,...(action==='sharing'?{published:!item.published}:{})}});
   await refresh();
   if(alive.current)setNotice(action==='remove'?'Voice introduction removed.':item.published?'Voice introduction is private.':'Voice introduction shared.');
  }catch(cause){if(alive.current)setError(message(cause));}
  finally{locked.current=false;if(alive.current)setBusy(false);}
 }
 const item=state?.item;
 const canRecord=Boolean(saved&&state?.processingAvailable);
 return <section className="account-panel profile-voice">
  <div className="operations-row"><h3><Mic size={18}/> Voice introduction</h3><button className="outline-button" type="button" disabled={busy||capturing} onClick={()=>{void refresh();}}>Refresh status</button></div>
  <p className="form-caption">Record or choose an audio clip up to 30 seconds. It stays private until a reviewer approves it and you choose to share.</p>
  {error&&<p role="alert" className="account-error">{error}</p>}
  {notice&&<p role="status" className="account-notice">{notice}</p>}
  {item?<div className="profile-voice-item">
   <div className="operations-row"><span className="status-pill">{item.status==='pending_review'?'Awaiting private review':item.status==='rejected'?'Not approved':item.published?'Shared on profile':'Approved · private'}</span><small>{item.duration.toFixed(1)} sec · {Math.ceil(item.bytes/1000)} KB</small></div>
   {item.reasonLabel&&<p className="form-caption">{item.reasonLabel}</p>}
   <PrivateProfileVoice key={item.id+':'+item.version} token={token} id={item.id}/>
   <div className="profile-voice-actions">
    {item.status==='approved'&&<button type="button" className="primary-button" disabled={busy||!item.published&&!state?.canPublish} onClick={()=>{void change('sharing');}}>{item.published?<EyeOff size={15}/>:<Eye size={15}/>} {item.published?'Make voice introduction private':'Share voice introduction'}</button>}
    <button type="button" className="outline-button" disabled={busy} onClick={()=>{void change('remove');}}><Trash2 size={15}/>Remove voice introduction</button>
   </div>
   {item.status==='approved'&&!state?.canPublish&&!item.published&&<p className="form-caption">Complete identity verification before sharing.</p>}
  </div>:<>
   {!saved&&<p className="form-caption">Save your profile to add a recording.</p>}
   {saved&&state&&!state.processingAvailable&&<p className="form-caption">Audio processing is temporarily unavailable.</p>}
   <form className="profile-voice-item" onSubmit={upload}>
    <div className="profile-voice-actions">
     {capturing?<><button type="button" className="outline-button" onClick={()=>recording.current?.stop()}><Square size={15}/>Stop recording</button><button type="button" className="outline-button" onClick={()=>recording.current?.cancel()}>Cancel recording</button><span role="status">{Math.floor(seconds)} / 30 sec</span></>:
      <button type="button" className="outline-button" disabled={!canRecord||busy} onClick={()=>{void record();}}><Mic size={15}/>Record voice introduction</button>}
     <label className="profile-voice-file">Choose audio file<input type="file" aria-label="Choose audio file" accept="audio/webm,audio/ogg,audio/mp4,audio/wav,audio/x-wav,.m4a" disabled={!canRecord||busy||capturing} onChange={event=>{
      const selected=event.target.files?.[0];if(!selected)return;
      event.target.value='';setError('');
      const type=selected.type.split(';')[0];
      const mime=type==='audio/x-m4a'||!type&&/\.m4a$/i.test(selected.name)?'audio/mp4':type;
      if(!state||!mimeTypes.includes(mime)||!selected.size||selected.size>state.maxInputBytes){setError('Choose an M4A, WebM, Ogg or WAV recording up to 2 MiB.');return;}
      choose(selected.slice(0,selected.size,mime));
     }}/></label>
    </div>
    {clip&&<><LocalVoicePreview clip={clip}/><label className="privacy-choice"><input type="checkbox" required checked={consent} disabled={busy||capturing} onChange={event=>setConsent(event.target.checked)}/><span>I agree to have this clip reviewed privately for the profile content policy.</span></label>
     <div className="profile-voice-actions"><button className="primary-button" disabled={!consent||busy||capturing}>{busy?'Processing audio…':'Submit for private review'}</button><button type="button" className="outline-button" disabled={busy||capturing} onClick={()=>choose(null)}>Discard recording</button></div>
    </>}
   </form>
  </>}
 </section>;
}

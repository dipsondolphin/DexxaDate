'use client';
import {useEffect,useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {api} from '../client';
const Detector=dynamic(()=>import('./detector'),{ssr:false,loading:()=> <p role="status">Preparing your private camera check…</p>});
export function Camera(){
  const [consent,setConsent]=useState(false),[session,setSession]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState('');
  const [privacy,setPrivacy]=useState('');
  useEffect(()=>{api('verification').then(r=>setPrivacy(r.notice??'')).catch(()=>setError('Please sign in to read your verification notice.'));},[]);
  async function start(){setBusy(true);setError('');try{
    const trust=await api('verification');if(!trust.notice||!trust.cameraEnabled)throw Error('Camera checks are not available yet.');
    if(!consent)throw Error('Please read and accept the camera notice first.');
    await api('verification/consent',{purpose:'BIOMETRIC_VERIFICATION',noticeVersion:trust.noticeVersion});
    const gallery=await api('member/photos'),ids=gallery.items.filter((p:any)=>p.kind==='photo'&&p.status==='approved').map((p:any)=>p.id).slice(0,10);
    if(ids.length<3)throw Error('Add at least three approved profile photos before your camera check.');
    setSession(await api('verification/photos',{requestKey:crypto.randomUUID(),photoIds:ids}));
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <><Link className="brand" href="/">♡ DexxaDate</Link><section className="card"><span className="eyebrow">SHOW UP AS YOU</span><h1>A real you.<br/>A confident beginning.</h1><p>We compare a short, live camera capture with your approved profile photos. Your capture stays private and is deleted after the decision; unfinished captures expire from storage. An uncertain result may need review.</p>
  {!session&&!result&&<><div className="privacy-note">{privacy||'The privacy notice is not available. Return to your account and try again later.'}</div><label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>I have read the privacy notice and consent to this biometric camera check.</label><button className="primary" disabled={!consent||!privacy||busy} onClick={()=>void start()}>{busy?'Preparing…':'Begin camera check →'}</button></>}
  {error&&<p className="notice error" role="alert">{error}</p>}
  {session&&<Detector session={session} done={async()=>{const verdict=await api('verification/photos/'+session.checkId+'/complete',{});setSession(null);setResult(verdict.outcome==='PASSED'?'Your photo check is complete.':verdict.outcome==='IN_PROGRESS'?'Your check is still processing. Return to your trust journey shortly.':'Your check needs a little more review.');(window as any).ReactNativeWebView?.postMessage(JSON.stringify({event:'verification-updated'}));}} failed={()=>{setSession(null);setError('Your camera check could not finish. Find good lighting and try again.');}}/>}
  {result&&<><p className="notice" role="status">{result}</p><Link href="/" className="primary link-button">Back to your trust journey →</Link></>}
  <small>Camera capture requires HTTPS, camera permission, and a supported browser. No saved video is accepted as a live check.</small></section></>;
}

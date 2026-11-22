import {useEffect,useRef,useState,type FormEvent} from 'react';
import {MailCheck,Mail,ArrowRight,ArrowLeft,KeyRound} from 'lucide-react';
import {api,ApiError} from './api';
type Delivery={mode:string;ready:boolean};
type EmailStatus={email:string;verified:boolean;source:string;deliveryMode:string;ready:boolean};
export type AccountLink={kind:'verify'|'reset';token:string};
export function readAccountLink():AccountLink|null{const p=new URLSearchParams(window.location.hash.slice(1)),kind=p.get('account-action');return kind==='verify'||kind==='reset'?{kind,token:p.get('token')||''}:null;}
export function AccountEmail({token}:{token:string}){
 const [status,setStatus]=useState<EmailStatus|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{let active=true;api<EmailStatus>('auth/email/status',token).then(s=>{if(active)setStatus(s);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[token]);
 async function request(){setBusy(true);setError('');setNotice('');try{const r=await api<{deliveryMode:string;status:string}>('auth/email/request',token,{method:'POST',body:{}});setNotice(r.status==='already_confirmed'?'Your email is already confirmed.':r.deliveryMode==='local'?'Saved to the local email preview. No email was sent. The server operator can open the message.':'Verification email queued. Check your inbox once it is delivered.');}catch(e){setError(e instanceof Error?e.message:'Unable to request verification');}finally{setBusy(false);}}
 return <div className="account-panel email-panel"><MailCheck size={26}/><div className="operations-row"><h3>A trusted way back to you.</h3><span className="status-pill">{status?.verified?status.source==='local'?'Confirmed in local preview':'Email confirmed':status?'Not confirmed':'Loading…'}</span></div>{status&&<p className="email-address">{status.email}</p>}<p className="form-caption">Confirm that you can receive account emails. Email confirmation is separate from government identity verification.</p>{status?.source==='local'&&<p className="form-caption">This confirmation used a local preview and does not establish real mailbox ownership.</p>}{error&&<p className="account-error" role="alert">{error}</p>}{notice&&<p className="account-notice" role="status">{notice}</p>}{status&&!status.verified&&<><p className="form-caption">{!status.ready?'Email delivery is not configured.':status.deliveryMode==='local'?'Local preview mode · no external email delivery.':'Verification links expire after 15 minutes.'}</p><button className="primary-button" disabled={busy||!status.ready} onClick={request}>{busy?'Preparing…':'Request verification link'}<Mail size={15}/></button></>}</div>;
}
export function ForgotPassword({onBack}:{onBack:()=>void}){
 const [delivery,setDelivery]=useState<Delivery|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [deliveryCheck,setDeliveryCheck]=useState(0);
 const submitting=useRef(false);
 useEffect(()=>{
  const controller=new AbortController();
  api<Delivery>('auth/email/capabilities',null,{signal:controller.signal})
   .then(result=>{if(!controller.signal.aborted)setDelivery(result);})
   .catch(cause=>{if(!controller.signal.aborted)setError(cause instanceof Error?cause.message:'Could not check email recovery.');});
  return()=>controller.abort();
 },[deliveryCheck]);
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(submitting.current||!delivery?.ready)return;const form=e.currentTarget,f=new FormData(form);submitting.current=true;setBusy(true);setError('');setNotice('');try{const r=await api<{message:string;deliveryMode:string}>('auth/password/forgot',null,{method:'POST',body:{email:f.get('email')}});setNotice(r.message+(r.deliveryMode==='local'?' Local preview only: no email was sent. The server operator can open a queued message.':''));form.reset();}catch(e){setError(e instanceof Error?e.message:'Unable to request recovery');}finally{submitting.current=false;setBusy(false);}}
 return <section className="account-workspace"><div className="page-heading"><div><p className="eyebrow">FIND YOUR WAY BACK</p><h1>A fresh start, securely.</h1><p className="subtitle">Request a recovery link for your registered email.</p></div></div><div className="account-panel recovery-panel"><KeyRound size={30}/><h2>Forgot your password?</h2><p className="form-caption">Links expire after 15 minutes and work once. Resetting your password signs out every session. Authenticator MFA stays enabled.</p>{delivery&&<p className="form-caption">{!delivery.ready?'Email delivery is not configured. Contact the server operator.':delivery.mode==='local'?'Local preview mode · no external email delivery.':'Email recovery is configured.'}</p>}{error&&<p className="account-error" role="alert">{error}</p>}{notice&&<p className="account-notice" role="status">{notice}</p>}{!delivery&&error&&<button className="outline-button" onClick={()=>{setError('');setDeliveryCheck(check=>check+1);}}>Retry connection</button>}<form onSubmit={submit}><label>Email address<input name="email" type="email" autoComplete="email" maxLength={254} required/></label><button className="primary-button" disabled={busy||!delivery?.ready}>{busy?'Preparing…':'Request recovery link'}<ArrowRight size={16}/></button></form><button className="outline-button" onClick={onBack}><ArrowLeft size={15}/>Back to sign in</button></div></section>;
}
export function AccountEmailAction({link,signedIn,onDone,onNewLink}:{link:AccountLink;signedIn:boolean;onDone:(message:string,resetApplied?:boolean)=>void;onNewLink:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState('');
 const [invalidLink,setInvalidLink]=useState(false);
 const submitting=useRef(false),requestId=useRef('');
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(submitting.current)return;
  const form=e.currentTarget,values=new FormData(form),reset=link.kind==='reset';
  setError('');setInvalidLink(false);
  if(reset&&values.get('newPassword')!==values.get('confirmPassword')){setError('The passwords do not match.');return;}
  if(reset&&!requestId.current)requestId.current=crypto.randomUUID();
  submitting.current=true;setBusy(true);
  try{
   const result=await api<{source?:string}>('auth/'+(reset?'password/reset':'email/confirm'),null,{method:'POST',body:reset?
    {token:link.token,requestId:requestId.current,newPassword:values.get('newPassword'),code:values.get('code')}:{token:link.token}});
   form.reset();
   setDone(reset?'Password reset. Every session is signed out. Sign in with your new password. Authenticator MFA stays enabled if it was already set up.':
    result.source==='local'?'Email confirmed in the local preview.':'Your email is confirmed. Identity verification remains separate.');
  }catch(cause){
   setInvalidLink(reset&&cause instanceof ApiError&&cause.status===400);
   setError(reset&&cause instanceof ApiError&&cause.status>=500?
    'We couldn’t confirm the reset. Submit the same password again to check whether it went through.':
    cause instanceof Error?cause.message:'Unable to complete this request.');
  }finally{submitting.current=false;setBusy(false);}
 }
 return <section className="account-workspace"><div className="page-heading"><div><p className="eyebrow">A LITTLE MORE PEACE OF MIND</p><h1>{link.kind==='verify'?'Confirm your email.':'Choose a fresh password.'}</h1></div></div><div className="account-panel recovery-panel">{link.kind==='verify'?<MailCheck size={32}/>:<KeyRound size={32}/>}<p className="form-caption">{link.kind==='verify'?'Confirm only if you requested this message. Opening this page does not confirm your email automatically.':'Use 12–128 characters. You will need to sign in again after resetting your password.'}</p>{error&&<p className="account-error" role="alert">{error}</p>}{done?<><p className="account-notice" role="status">{done}</p><button className="primary-button" onClick={()=>onDone(done,link.kind==='reset')}>{signedIn&&link.kind==='verify'?'Back to your account':'Continue to sign in'}<ArrowRight size={15}/></button></>:<><form onSubmit={submit}>{link.kind==='reset'&&<><label>New password<input name="newPassword" disabled={busy} type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label><label>Confirm new password<input name="confirmPassword" disabled={busy} type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label><label>Authenticator or recovery code (if MFA is enabled)<input name="code" disabled={busy} type="text" autoComplete="one-time-code" maxLength={39}/></label><p className="form-caption">Email recovery cannot disable or bypass authenticator MFA.</p></>}<button className="primary-button" disabled={busy}>{busy?'One moment…':link.kind==='verify'?'Confirm email':'Reset password'}<ArrowRight size={15}/></button></form>{invalidLink&&!signedIn&&<button className="outline-button" onClick={onNewLink}>Request a new link</button>}<button className="outline-button" disabled={busy} onClick={()=>onDone('')}>{signedIn?'Back to your account':'Back to sign in'}</button></>}</div></section>;
}

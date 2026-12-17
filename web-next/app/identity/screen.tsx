'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {api} from '../client';
import {CountrySelect} from '../countries';
import {launchIdentity} from '../portal';
export function IdentityScreen(){
 const [trust,setTrust]=useState<any>(null),[country,setCountry]=useState('NG'),[kind,setKind]=useState('NIN'),[number,setNumber]=useState(''),[consent,setConsent]=useState(false),[session,setSession]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{api('verification').then(setTrust).catch(e=>setError(e.message));api('member/country-hint').then(r=>{if(/^[A-Z]{2}$/.test(r.country)){setCountry(r.country);setKind(r.country==='NG'?'NIN':'PASSPORT');}}).catch(()=>{});},[]);
 async function start(){setBusy(true);setError('');try{
  await api('verification/consent',{purpose:'ID_VERIFICATION',noticeVersion:trust.noticeVersion});
  const result=await api('verification/identity',{requestKey:crypto.randomUUID(),country,documentType:kind,...(number?{documentNumber:number}:{})});
  setNumber('');setSession(result);if(result.token)await launchIdentity(result,country,kind);else setNotice('Your identity check has been submitted.');
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <><Link href="/" className="brand">♡ DexxaDate</Link><section className="card"><span className="eyebrow">A MORE CONFIDENT CONNECTION</span><h1>Your identity.<br/>Checked privately.</h1><p>Choose the country that issued your identification. Your document is never visible on your profile.</p>{error&&<p className="notice error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
 <form onSubmit={e=>{e.preventDefault();void start();}}><label>Country of your identification<CountrySelect value={country} onChange={value=>{setCountry(value);setKind(value==='NG'?'NIN':'PASSPORT');}}/></label><label>Identification<select value={kind} onChange={e=>setKind(e.target.value)}>{(country==='NG'?['NIN','PASSPORT','ID_CARD','DRIVERS_LICENSE']:['PASSPORT','ID_CARD','DRIVERS_LICENSE']).map(k=><option key={k} value={k}>{k.replaceAll('_',' ')}</option>)}</select></label>{country==='NG'&&kind==='NIN'&&<label>Identification number<input autoComplete="off" inputMode="numeric" value={number} maxLength={11} onChange={e=>setNumber(e.target.value)}/></label>}<div className="privacy-note">{trust?.notice||'The privacy notice is not available yet.'}</div><label className="check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>I have read the notice and consent to this private identity check.</label><button className="primary" disabled={!consent||!trust?.notice||!trust?.identityEnabled||busy}>Continue securely →</button></form><div id="identity-sdk"/>
 {session&&<button className="secondary" disabled={busy} onClick={()=>{setBusy(true);void api('verification/identity/'+session.checkId+'/refresh',{}).then(r=>{setNotice(r.outcome==='IN_PROGRESS'?'Your check is still processing.':'Your verification status has been updated.');(window as any).ReactNativeWebView?.postMessage(JSON.stringify({event:'verification-updated'}));}).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Check my result</button>}</section></>;
}

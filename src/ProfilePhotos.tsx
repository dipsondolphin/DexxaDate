import {useEffect,useRef,useState,type FormEvent} from 'react';
import {Camera,ImagePlus,LockKeyhole,RefreshCw,ArrowUp,Eye,EyeOff,Trash2,ShieldCheck,UserRound} from 'lucide-react';
import {api,ApiError} from './api';
import './media.css';
import './profile-photo-sharing.css';
export type Photo={id:string;status:string;published:boolean;position:number;version:number;width:number;height:number;bytes:number;reasonLabel:string;createdAt:string;originalDeleteAt?:string|null};
export type Gallery={
 items:Photo[];version:number;canPublish:boolean;configured:boolean;maxPhotos:number;minSharedPhotos:number;galleryShared:boolean;
};
export function PrivatePhoto({token,id,review=false,revision=0,alt='Profile photo'}:{token:string;id:string;review?:boolean;revision?:number;alt?:string}){
 const [url,setUrl]=useState(''),[failed,setFailed]=useState(false),[visible,setVisible]=useState(false);const box=useRef<HTMLSpanElement>(null);
 useEffect(()=>{const element=box.current;if(!element)return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:'150px'});observer.observe(element);return()=>observer.disconnect();},[]);
 useEffect(()=>{if(!visible)return;let alive=true,objectUrl='';const controller=new AbortController();setUrl('');setFailed(false);
  void fetch(`/api/profiles/media/${review?'review/':''}${id}/content`,{headers:{Authorization:`Bearer ${token}`},signal:controller.signal,cache:'no-store'}).then(async r=>{if(r.status===401)window.dispatchEvent(new CustomEvent('solace-session-invalid',{detail:token}));if(!r.ok||r.headers.get('content-type')!=='image/webp')throw Error();const blob=await r.blob();if(!alive)return;objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}).catch(()=>{if(alive)setFailed(true);});
  return()=>{alive=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[token,id,review,revision,visible]);
 return <span className="private-photo" ref={box}>{url?<img src={url} alt={alt} decoding="async"/>:<span className="photo-fallback"><UserRound size={28}/><small>{failed?'Photo unavailable':'Private photo'}</small></span>}</span>;
}
export function ProfilePhotos({token,saved,onGalleryChange}:{token:string;saved:boolean;onGalleryChange?:(gallery:Gallery)=>void}){
 const [gallery,setGallery]=useState<Gallery|null>(null),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState<string[]>([]);
 const uploadId=useRef(''),input=useRef<HTMLInputElement>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;};},[token]);
 useEffect(()=>{if(gallery)onGalleryChange?.(gallery);},[gallery,onGalleryChange]);
 const approved=gallery?.items.filter(photo=>photo.status==='approved')??[];
 const selectedApproved=approved.filter(photo=>selected.includes(photo.id)).map(photo=>photo.id);
 const sharedCount=approved.filter(photo=>photo.published).length;
 const full=Boolean(gallery&&gallery.items.length>=gallery.maxPhotos);
 async function load(){try{const r=await api<Gallery>('profiles/me/media',token);if(alive.current){setGallery(r);setError('');}}catch(e){if(alive.current)setError(e instanceof Error?e.message:'Unable to load your photos.');}}
 async function upload(e:FormEvent){e.preventDefault();if(!file||busy||full)return;setBusy(true);setError('');setNotice('');try{
  const r=await fetch('/api/profiles/me/media',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':file.type,'X-Upload-Id':uploadId.current},body:file,signal:AbortSignal.timeout(60000)}),body=await r.json();if(r.status===401)window.dispatchEvent(new CustomEvent('solace-session-invalid',{detail:token}));if(!r.ok)throw new ApiError(r.status,body.error||'Upload failed.');if(!alive.current)return;setGallery(body);setFile(null);if(input.current)input.current.value='';setNotice('Photo received. Only you and authorized reviewers can see it while it awaits review.');
 }catch(e){if(alive.current)setError(e instanceof Error?e.message:'The upload could not finish. You can retry the same photo.');}finally{if(alive.current)setBusy(false);}}
 async function change(photo:Photo,kind:'sharing'|'remove'|'first'){
  setBusy(true);setError('');setNotice('');try{
   const result=kind==='first'?await api<Gallery>('profiles/me/media/order',token,{method:'PUT',body:{version:gallery?.version,ids:[photo.id,...(gallery?.items||[]).filter(p=>p.id!==photo.id).map(p=>p.id)]}}):await api<Gallery>(`profiles/me/media/${photo.id}/${kind}`,token,{method:'POST',body:{version:photo.version,...(kind==='sharing'?{published:!photo.published}:{})}});
   if(alive.current){
    const wentPrivate=gallery?.galleryShared&&!result.galleryShared;
    setGallery(result);
    setNotice(wentPrivate?'Your gallery is private until you share a complete set again.':kind==='remove'?'Photo removed from your collection.':kind==='first'?'Photo order updated.':photo.published?'Photo is now private.':'Photo is now shared with eligible verified members.');
   }
  }catch(e){if(alive.current)setError(e instanceof Error?e.message:'Unable to update this photo. Refresh and try again.');}finally{if(alive.current)setBusy(false);}
 }
 async function shareGallery(){
  if(!gallery||busy||selectedApproved.length<gallery.minSharedPhotos)return;
  setBusy(true);setError('');setNotice('');
  try{
   const result=await api<Gallery>('profiles/me/media/sharing',token,{method:'POST',body:{version:gallery.version,ids:selectedApproved}});
   if(alive.current){setGallery(result);setSelected([]);setNotice('Your selected photos are shared with eligible verified members.');}
  }catch(e){if(alive.current)setError(e instanceof Error?e.message:'Unable to share your gallery.');}
  finally{if(alive.current)setBusy(false);}
 }
 return <section className="account-panel profile-photos" aria-labelledby="profile-photos-title"><div className="media-section-heading"><div><p className="eyebrow">A LITTLE MORE YOU</p><h2 id="profile-photos-title">Your photos. Your choice.</h2></div>{gallery&&<span className="media-count">{gallery.items.length} / {gallery.maxPhotos}</span>}</div>
 {gallery&&<p className="form-caption">Add up to {gallery.maxPhotos} photos. Every photo starts private. Choose at least {gallery.minSharedPhotos} approved photos to share your gallery.</p>}
 {error&&<p className="account-error" role="alert">{error}</p>}{notice&&<p className="account-notice" role="status">{notice}</p>}
 <div className="photo-grid">{gallery?.items.map((photo,index)=><article className="photo-tile" key={photo.id}>
  <div className="photo-picture"><PrivatePhoto token={token} id={photo.id} revision={photo.version} alt={`Your profile photo ${index+1}`}/>
   <span className={`photo-status ${photo.status}`}><span/>{photo.status==='pending_review'?'Awaiting review':photo.status==='approved'?photo.published?'Shared on profile':'Approved · private':'Needs a new photo'}</span>
  </div>
  <div className="photo-tile-body">
   <div className="photo-meta"><strong>Photo {index+1}</strong><span>{Math.max(1,Math.round(photo.bytes/1024))} KB</span></div>
   {photo.reasonLabel&&<p className="form-caption">{photo.reasonLabel}</p>}
   <div className="photo-actions">
    {photo.status==='approved'&&(gallery.galleryShared?
     <button className="outline-button" type="button" disabled={busy||!photo.published&&!gallery.canPublish} onClick={()=>{void change(photo,'sharing');}}>
      {photo.published?<EyeOff size={14}/>:<Eye size={14}/>} {photo.published?'Make private':'Share on profile'}
     </button>:
     <label className="photo-share-option"><input type="checkbox" aria-label={`Select photo ${index+1} to share`} disabled={busy||!gallery.canPublish} checked={selected.includes(photo.id)}
      onChange={event=>{const checked=event.target.checked;setSelected(ids=>checked?[...ids,photo.id]:ids.filter(id=>id!==photo.id));}}/> Share in gallery</label>)}
    {index>0&&<button className="photo-icon-button" type="button" disabled={busy} onClick={()=>{void change(photo,'first');}} aria-label={`Make photo ${index+1} first`}><ArrowUp size={15}/></button>}
    <button className="photo-icon-button" type="button" disabled={busy} onClick={()=>{void change(photo,'remove');}} aria-label={`Remove photo ${index+1}`}><Trash2 size={15}/></button>
   </div>
  </div>
 </article>)}{gallery&&!gallery.items.length&&<div className="photo-empty"><Camera size={32}/><strong>Add your first photo.</strong></div>}</div>
 {gallery&&!gallery.galleryShared&&approved.length>0&&<div className="photo-gallery-sharing">
  <span>{approved.length<gallery.minSharedPhotos?`${approved.length} of ${gallery.minSharedPhotos} photos approved`:`${selectedApproved.length} selected`}</span>
  <button className="primary-button" type="button" disabled={busy||!gallery.canPublish||selectedApproved.length<gallery.minSharedPhotos} onClick={()=>{void shareGallery();}}><Eye size={15}/> Share selected photos</button>
 </div>}
 {gallery?.galleryShared&&sharedCount===gallery.minSharedPhotos&&<p className="form-caption">Making a shared photo private or removing it will make this gallery private.</p>}
 <div className="photo-trust-line"><ShieldCheck size={17}/><span>Reviewed before sharing. Location metadata removed. No public photo links.</span></div>
 {!gallery?.canPublish&&<p className="form-caption"><LockKeyhole size={13}/> Identity verification is required to share approved photos with members.</p>}
 <form className="photo-upload" onSubmit={e=>{void upload(e);}}><label className="photo-file-label"><ImagePlus size={19}/><span className="upload-file-copy"><strong>Choose a photo</strong><small>JPG, PNG or still WebP · up to 4 MiB</small><span className="upload-file-name" aria-live="polite">{file?.name ?? 'No file chosen'}</span></span><input ref={input} type="file" aria-label="Choose a profile photo" accept="image/jpeg,image/png,image/webp" disabled={busy||!saved||!gallery?.configured||full} onChange={e=>{const chosen=e.target.files?.[0]||null;setError('');if(chosen&&(chosen.size>4194304||!['image/jpeg','image/png','image/webp'].includes(chosen.type))){setFile(null);setError('Choose a JPG, PNG or still WebP no larger than 4 MiB.');return;}setFile(chosen);uploadId.current=crypto.randomUUID();}}/></label><button className="primary-button" disabled={busy||!file||!saved||!gallery?.configured||full}>{busy?'Preparing your photo…':'Submit for review'}</button></form>
 {full&&<p className="form-caption">Remove a photo to add another.</p>}
 {!saved&&<p className="form-caption">Save your profile before adding photos.</p>}{gallery&&!gallery.configured&&<p className="form-caption">Photo uploads are currently unavailable.</p>}
 <button className="outline-button media-refresh" type="button" disabled={busy} onClick={()=>{void load();}}><RefreshCw size={14}/> Refresh photo status</button><div className="video-policy"><LockKeyhole size={17}/><p><strong>Your shared photos stay. Originals don’t accumulate.</strong><span>Original files are deleted 90 days after first sharing. Unshared originals expire after 90 days too.</span></p></div></section>;
}

import {useEffect, useRef, useState} from 'react';
import {HeartHandshake} from 'lucide-react';
import {api} from './api';

type Comparison = {key:string;label:string;shared:string[]};
export function CompatibilityReport({token,id}: {token:string;id:string}) {
  const [data,setData]=useState<Comparison[]|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++;},[token,id]);
  async function compare(){
    const request=++generation.current;
    setBusy(true);setError('');setData(null);
    try{
      const result=await api<{comparisons:Comparison[]}>('relationships/connections/'+encodeURIComponent(id)+'/compatibility',token);
      if(request===generation.current)setData(result.comparisons);
    }catch(cause){
      if(request===generation.current)setError(cause instanceof Error?cause.message:'Shared comparison unavailable.');
    }finally{if(request===generation.current)setBusy(false);}
  }
  return <section className="journey-proposal">
    <h4>Compatibility report</h4>
    <p className="form-caption">Compare the relationship intention, values, interests and languages you both chose to share.</p>
    <button className="outline-button" disabled={busy} onClick={()=>void compare()}><HeartHandshake size={16}/>{busy?'Comparing…':'Compare shared answers'}</button>
    {error&&<p role="alert" className="account-error">{error}</p>}
    {data&&(data.length? <dl>{data.map(row=><div key={row.key}><dt>{row.label}</dt><dd>{row.shared.length?row.shared.join(' · '):'No exact overlap in the shared answers'}</dd></div>)}</dl>
      : <p className="form-caption" role="status">You haven’t both shared answers in the same areas yet.</p>)}
  </section>;
}

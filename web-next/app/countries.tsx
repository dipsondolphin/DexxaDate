'use client';
import {useEffect,useState} from 'react';
import {api} from './client';
export function CountrySelect({value,onChange}:{value:string;onChange:(value:string)=>void}){
 const [regions,setRegions]=useState<{code:string;name:string}[]>([]);
 useEffect(()=>{let active=true;api('member/regions').then(r=>{if(active)setRegions(r.regions);}).catch(()=>{});return()=>{active=false;};},[]);
 return <select value={value} onChange={e=>onChange(e.target.value)}>{(regions.length?regions:[{code:value,name:new Intl.DisplayNames(['en'],{type:'region'}).of(value)??value}]).map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select>;
}

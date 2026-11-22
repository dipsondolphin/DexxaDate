import {useEffect,useRef,useState} from 'react';

export function useLiveInbox(token:string,onSync:()=>void,onClosed:(id:string)=>void){
 const callback=useRef(onSync);callback.current=onSync;
 const closed=useRef(onClosed);closed.current=onClosed;
 const [state,setState]=useState<'connecting'|'live'|'reconnecting'|'paused'>('connecting');
 useEffect(()=>{
  let stopped=false,controller:AbortController|null=null,timer:number|undefined,refreshTimer:number|undefined,watchdog:number|undefined,attempt=0,generation=0;
  function sync(){if(refreshTimer!==undefined)return;refreshTimer=window.setTimeout(()=>{refreshTimer=undefined;if(!stopped&&!document.hidden)callback.current();},120);}
  async function connect(){
   if(stopped||document.hidden||!navigator.onLine){if(!stopped)setState(document.hidden?'paused':'reconnecting');return;}const current=++generation,request=new AbortController();controller=request;setState(attempt?'reconnecting':'connecting');
   const arm=()=>{clearTimeout(watchdog);watchdog=window.setTimeout(()=>request.abort(),16000);};arm();
   try{
    const response=await fetch('/api/relationships/events',{headers:{Authorization:'Bearer '+token,Accept:'text/event-stream'},cache:'no-store',signal:request.signal});
    if(stopped||current!==generation)return;
    if(response.status===401){window.dispatchEvent(new CustomEvent('solace-session-invalid',{detail:token}));return;}
    if(!response.ok||!response.headers.get('content-type')?.startsWith('text/event-stream')||!response.body)throw Error();
    const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
    try{while(!stopped&&!document.hidden&&current===generation){const part=await reader.read();if(part.done||stopped||current!==generation)break;arm();buffer+=decoder.decode(part.value,{stream:true});if(buffer.length>16384)throw Error();let end;
     while((end=buffer.indexOf('\n\n'))!==-1){const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);if(frame.startsWith('event: ready\n')){attempt=0;setState('live');sync();}else if(frame.startsWith('event: sync\n'))sync();else if(frame.startsWith('event: closed-thread\ndata: ')){try{const {id}=JSON.parse(frame.slice('event: closed-thread\ndata: '.length));if(typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id))closed.current(id);}catch{}}}
    }}finally{await reader.cancel().catch(()=>{});}
   }catch{if(!stopped&&!document.hidden&&current===generation)setState('reconnecting');}
   finally{if(current===generation)clearTimeout(watchdog);}
   if(!stopped&&!document.hidden&&navigator.onLine&&current===generation){setState('reconnecting');const delay=Math.min(30000,1000*2**Math.min(attempt++,5))+Math.random()*500;timer=window.setTimeout(()=>{void connect();},delay);}
  }
  function visibility(){generation++;clearTimeout(timer);clearTimeout(watchdog);controller?.abort();if(document.hidden)setState('paused');else if(!navigator.onLine)setState('reconnecting');else{attempt=0;sync();timer=window.setTimeout(()=>{void connect();},150);}}
  void connect();document.addEventListener('visibilitychange',visibility);window.addEventListener('online',visibility);window.addEventListener('offline',visibility);
  return()=>{stopped=true;generation++;clearTimeout(timer);clearTimeout(refreshTimer);clearTimeout(watchdog);controller?.abort();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('online',visibility);window.removeEventListener('offline',visibility);};
 },[token]);
 return state;
}

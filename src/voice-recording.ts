import {captureVoiceMedia} from './voice-capture.ts';
export type VoiceRecording={stop:()=>void;cancel:()=>void;done:Promise<Blob|null>};
export async function beginVoiceRecording(onTime:(seconds:number)=>void):Promise<VoiceRecording>{
 if(typeof MediaRecorder==='undefined')throw Error('This browser cannot record audio. You can choose an existing recording instead.');
 const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
 if(!type)throw Error('No supported recording format is available. Choose an existing recording instead.');
 const stream=await captureVoiceMedia();let recorder:MediaRecorder;
 try{recorder=new MediaRecorder(stream,{mimeType:type,audioBitsPerSecond:32000});}catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
 let chunks:Blob[]=[],bytes=0,ended=false,canceled=false,resolve:(value:Blob|null)=>void;
 const done=new Promise<Blob|null>(r=>{resolve=r;}),started=performance.now();
 const tracks=()=>stream.getTracks().forEach(t=>t.stop());
 const finish=()=>{if(ended)return;ended=true;clearTimeout(limit);clearInterval(ticker);tracks();const result=!canceled&&bytes>0&&bytes<=2097152?new Blob(chunks,{type:recorder.mimeType}):null;chunks=[];resolve(result);};
 const stop=()=>{tracks();if(recorder.state!=='inactive')recorder.stop();else finish();};
 const cancel=()=>{canceled=true;stop();};
 recorder.ondataavailable=e=>{if(!canceled&&e.data.size){bytes+=e.data.size;if(bytes>2097152){cancel();return;}chunks.push(e.data);}};
 recorder.onerror=()=>{canceled=true;stop();};recorder.onstop=finish;
 const ticker=setInterval(()=>onTime(Math.min(30,(performance.now()-started)/1000)),200),limit=setTimeout(stop,29500);
 try{recorder.start(250);}catch(e){canceled=true;finish();throw e;}
 return{stop,cancel,done};
}

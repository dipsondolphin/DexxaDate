// Compiled only by tests/call-vite.config.ts. Production uses src/call-media.ts.
export const syntheticCallMedia=true;
export const callMediaLabel='Synthetic video and silent audio · no camera or microphone access';
export type CallMedia={stream:MediaStream;dispose:()=>void};
export async function captureCallMedia(kind:'voice'|'video'):Promise<CallMedia>{
 const context=new AudioContext(),source=context.createConstantSource(),destination=context.createMediaStreamDestination();source.offset.value=0;source.connect(destination);source.start();await context.resume();
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const graphics=canvas.getContext('2d')!,hue=Math.floor(Math.random()*180+200);let tick=0;
 const draw=()=>{tick++;const gradient=graphics.createLinearGradient(0,0,320,180);gradient.addColorStop(0,`hsl(${hue},32%,27%)`);gradient.addColorStop(1,`hsl(${hue+70},35%,12%)`);graphics.fillStyle=gradient;graphics.fillRect(0,0,320,180);graphics.fillStyle='#ecd8f3';graphics.font='19px sans-serif';graphics.fillText('solace. / video test',24,66);graphics.font='11px sans-serif';graphics.fillStyle='#c7accf';graphics.fillText('GENERATED MEDIA · NO CAMERA',24,91);graphics.fillStyle='#e3b5b5';graphics.beginPath();graphics.arc(30+tick%260,133,5,0,Math.PI*2);graphics.fill();};draw();const timer=window.setInterval(draw,100);
 const video=kind==='video'?canvas.captureStream(10):null,stream=new MediaStream([...destination.stream.getAudioTracks(),...(video?.getVideoTracks()||[])]);let disposed=false;
 return{stream,dispose:()=>{if(disposed)return;disposed=true;clearInterval(timer);stream.getTracks().forEach(t=>t.stop());source.stop();source.disconnect();void context.close();}};
}

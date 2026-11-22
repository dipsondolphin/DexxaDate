export const syntheticCallMedia=false;
export const callMediaLabel='Your microphone and camera';
export type CallMedia={stream:MediaStream;dispose:()=>void};
export async function captureCallMedia(kind:'voice'|'video'):Promise<CallMedia>{
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error('Calling needs a secure browser connection and microphone access.');
 const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:kind==='video'?{width:{ideal:640,max:854},height:{ideal:360,max:480},frameRate:{ideal:20,max:24},facingMode:'user'}:false});
 return{stream,dispose:()=>stream.getTracks().forEach(track=>track.stop())};
}

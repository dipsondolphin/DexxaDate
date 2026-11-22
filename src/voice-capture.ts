export const syntheticVoiceCapture=false;
export async function captureVoiceMedia(){
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error('Voice recording needs a secure browser with microphone support.');
 return navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1},video:false});
}

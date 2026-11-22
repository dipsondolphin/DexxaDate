import {api,ApiError} from './api.ts';
export type CallView={id:string;connectionId:string;kind:'voice'|'video';status:string;version:number;role:'caller'|'callee';onThisDevice:boolean;directRequested:boolean;transport:'direct'|'relay'|null;createdAt:number;acceptedAt:number|null;connectedAt:number|null;endedAt:number|null;reason:string;ringEnd:number;hardEnd:number};
export type CallDiagnostics={route:string;audioReceived:boolean;videoReceived:boolean};
type Hooks={remote:(stream:MediaStream)=>void;state:(state:string)=>void;fatal:(message:string)=>void;diagnostics:(value:CallDiagnostics)=>void};
export class CallPeer{
 private pc:RTCPeerConnection|null=null;private closed=false;private timer:ReturnType<typeof setTimeout>|undefined;private disconnect:ReturnType<typeof setTimeout>|undefined;private heartbeat:ReturnType<typeof setInterval>|undefined;private beatBusy=false;private remote=new MediaStream();private offered=false;
 private controller=new AbortController();private retry:ReturnType<typeof setTimeout>|undefined;private deadline:ReturnType<typeof setTimeout>|undefined;
 private recovering=false;private transportInterrupted=false;private authorityEpoch=0;private statsBusy=false;
 private userMuted={audio:false,video:false};
 private call:CallView;private token:string;private local:MediaStream;private hooks:Hooks;
 constructor(call:CallView,token:string,local:MediaStream,hooks:Hooks){
  this.call=call;this.token=token;this.local=local;this.hooks=hooks;
  this.userMuted.audio=local.getAudioTracks().some(track=>!track.enabled);
  this.userMuted.video=local.getVideoTracks().some(track=>!track.enabled);
 }
 private async request<T>(action:string,body?:unknown){if(this.closed)throw Error('Call closed');return api<T>(`relationships/calls/${this.call.id}/${action}`,this.token,{method:body===undefined?'GET':'POST',body,signal:this.controller.signal,timeoutMs:action==='heartbeat'?3500:5500});}
 private temporary(error:unknown){return error instanceof ApiError&&[500,502,503,504].includes(error.status);}
 private applyMedia(){for(const track of this.local.getTracks())track.enabled=!this.recovering&&!this.transportInterrupted&&!this.userMuted[track.kind==='video'?'video':'audio'];}
 setMuted(kind:'audio'|'video',muted:boolean){this.userMuted[kind]=muted;this.applyMedia();}
 async start(){try{
  const ice=await this.request<RTCConfiguration>('ice');if(this.closed)return;const pc=this.pc=new RTCPeerConnection({...ice,bundlePolicy:'max-bundle',rtcpMuxPolicy:'require',iceCandidatePoolSize:0});
  for(const track of this.local.getTracks())pc.addTrack(track,this.local);
  pc.ontrack=event=>{if(this.closed)return;for(const track of event.streams[0]?.getTracks()||[event.track])if(!this.remote.getTracks().some(t=>t.id===track.id))this.remote.addTrack(track);this.hooks.remote(this.remote);};
  pc.onconnectionstatechange=()=>{if(this.closed)return;if(pc.connectionState==='connected'){
   clearTimeout(this.disconnect);this.disconnect=undefined;
   if(this.transportInterrupted){this.transportInterrupted=false;this.pauseForAuthority();}
   if(!this.recovering)this.hooks.state('connected');void this.beat();
  }else if(pc.connectionState==='failed'||pc.connectionState==='closed')this.fail('The connection could not be established. Please try a new invitation.');
  else if(pc.connectionState==='disconnected'){
   this.transportInterrupted=true;this.applyMedia();this.hooks.state('reconnecting');
   this.disconnect??=setTimeout(()=>{if(pc.connectionState!=='connected')this.fail('Your connection was interrupted. Start a new call when you are ready.');},8000);
  }else if(!this.recovering&&!this.transportInterrupted)this.hooks.state(pc.connectionState);};
  this.heartbeat=setInterval(()=>{void this.beat();},5000);this.hooks.state('connecting');void this.beat();
  if(this.call.role==='caller'){await pc.setLocalDescription(await pc.createOffer());await this.gather(pc);if(this.closed)return;await this.sendDescription(pc.localDescription!);this.offered=true;}
  void this.poll();
 }catch(e){if(!this.closed)this.fail(e instanceof Error?e.message:'The call could not start.');}}
 private gather(pc:RTCPeerConnection){return new Promise<void>((resolve,reject)=>{if(pc.iceGatheringState==='complete'){resolve();return;}const finish=()=>{if(pc.iceGatheringState==='complete'){clearTimeout(timeout);pc.removeEventListener('icegatheringstatechange',finish);resolve();}};const timeout=setTimeout(()=>{pc.removeEventListener('icegatheringstatechange',finish);if(this.closed)reject(Error('Call closed'));else if(pc.localDescription?.sdp.includes('a=candidate:'))resolve();else reject(Error('A safe network connection is unavailable. Try another network or contact support.'));},10000);pc.addEventListener('icegatheringstatechange',finish);});}
 private async sendDescription(description:RTCSessionDescriptionInit){
  const body={clientId:crypto.randomUUID(),type:description.type,sdp:description.sdp};
  try{await this.request('signals',body);}catch(e){if(!this.temporary(e)||this.closed)throw e;await this.request('signals',body);}
  await this.tune();
 }
 private async tune(){if(!this.pc)return;for(const sender of this.pc.getSenders()){const parameters=sender.getParameters();if(parameters.encodings?.length){parameters.encodings[0].maxBitrate=sender.track?.kind==='video'?450000:32000;try{await sender.setParameters(parameters);}catch{}}}}
 private async poll(){if(this.closed||!this.pc)return;try{
  const data=await this.request<{description:RTCSessionDescriptionInit|null}>('signals');if(this.closed)return;
  if(data.description&&!this.pc.remoteDescription){await this.pc.setRemoteDescription(data.description);if(this.call.role==='callee'&&!this.offered){await this.pc.setLocalDescription(await this.pc.createAnswer());await this.gather(this.pc);if(this.closed)return;await this.sendDescription(this.pc.localDescription!);this.offered=true;}await this.tune();}
  if(!this.pc.remoteDescription)this.timer=setTimeout(()=>{void this.poll();},1000);
 }catch(e){if(!this.closed)this.fail(e instanceof Error?e.message:'Call setup was interrupted.');}}
 private pauseForAuthority(){
  this.authorityEpoch++;
  if(this.recovering)return;this.recovering=true;this.applyMedia();this.hooks.state('reconnecting');
  this.deadline=setTimeout(()=>this.fail('The call could not reconnect. Your microphone and camera are off.'),8000);
 }
 interrupt(){if(!this.closed){this.pauseForAuthority();void this.beat();}}
 async verify(){await this.beat();}
 private async beat(){
  if(this.closed||!this.pc||this.beatBusy)return;
  this.beatBusy=true;const pc=this.pc,epoch=this.authorityEpoch;
  try{
   const status=await this.request<CallView>('heartbeat',{connected:pc.connectionState==='connected'});
   if(this.closed)return;
   if(!['connecting','active'].includes(status.status)){this.fail('This call has ended.');return;}
   if(epoch!==this.authorityEpoch){clearTimeout(this.retry);this.retry=setTimeout(()=>{void this.beat();},150);return;}
   if(this.recovering){this.recovering=false;clearTimeout(this.deadline);clearTimeout(this.retry);this.applyMedia();if(!this.transportInterrupted)this.hooks.state(pc.connectionState);}
   // Browser diagnostics do not control authorization or delay the next heartbeat.
   void this.diagnose(pc).catch(()=>{});
  }catch(e){if(!this.closed){
   if(this.temporary(e)){this.pauseForAuthority();clearTimeout(this.retry);this.retry=setTimeout(()=>{void this.beat();},900);}
   else this.fail(e instanceof Error?e.message:'We could not confirm that this call is still authorized.');
  }}finally{this.beatBusy=false;}
 }
 private async diagnose(pc:RTCPeerConnection){
  if(this.statsBusy)return;this.statsBusy=true;
  try{const stats=await pc.getStats();let route='Connecting',audioReceived=false,videoReceived=false;stats.forEach(report=>{if(report.type==='transport'&&report.selectedCandidatePairId){const pair=stats.get(report.selectedCandidatePairId),local=pair&&stats.get(pair.localCandidateId),remote=pair&&stats.get(pair.remoteCandidateId);if(local&&remote)route=local.candidateType==='relay'||remote.candidateType==='relay'?'Private relay':'Direct connection';}if(report.type==='inbound-rtp'&&report.bytesReceived>0){if((report.kind||report.mediaType)==='audio')audioReceived=true;if((report.kind||report.mediaType)==='video'&&((report.framesDecoded||report.framesReceived||0)>0))videoReceived=true;}});if(!this.closed&&!this.recovering)this.hooks.diagnostics({route,audioReceived,videoReceived});}finally{this.statsBusy=false;}
 }
 private fail(message:string){if(this.closed)return;this.close();this.hooks.fatal(message);}
 close(){if(this.closed)return;this.closed=true;this.controller.abort();clearTimeout(this.timer);clearTimeout(this.disconnect);clearTimeout(this.retry);clearTimeout(this.deadline);clearInterval(this.heartbeat);if(this.pc){this.pc.ontrack=null;this.pc.onconnectionstatechange=null;this.pc.close();this.pc=null;}this.local.getTracks().forEach(t=>t.stop());this.remote.getTracks().forEach(t=>t.stop());}
}

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CallPeer} from '../src/call-peer.ts';

class Stream {
 constructor(tracks=[]){this.tracks=tracks;}
 getTracks(){return this.tracks;}
 getAudioTracks(){return this.tracks.filter(track=>track.kind==='audio');}
 getVideoTracks(){return this.tracks.filter(track=>track.kind==='video');}
}
class Peer {
 connectionState='connected';remoteDescription=null;
 addTrack(){} getSenders(){return [];}
 async setRemoteDescription(value){this.remoteDescription=value;}
 async createAnswer(){return{type:'answer',sdp:'fictional answer'};}
 async setLocalDescription(value){this.localDescription=value;}
 iceGatheringState='complete';
 getStats(){return Promise.reject(Error('Browser stats unavailable'));}
 close(){this.connectionState='closed';}
}
function fixture(t){
 const track=kind=>({kind,enabled:true,stopped:false,stop(){this.stopped=true;}});
 const audio=track('audio'),video=track('video'),states=[],fatal=[],signals=[];
 const originals=Object.fromEntries(['MediaStream','RTCPeerConnection','fetch'].map(key=>[key,globalThis[key]]));
 globalThis.MediaStream=Stream;globalThis.RTCPeerConnection=Peer;
 const box={heartbeat:200,dropSignal:false};
 globalThis.fetch=async(url,options)=>{
  if(url.endsWith('/ice'))return Response.json({iceTransportPolicy:'relay'});
  if(url.endsWith('/signals')&&options.method==='GET')return Response.json({description:{type:'offer',sdp:'fictional offer'}});
  if(url.endsWith('/signals')){signals.push(JSON.parse(options.body));if(box.dropSignal&&signals.length===1)throw Error('Lost response');return Response.json({status:'accepted'});}
  if(url.endsWith('/heartbeat'))return Response.json(box.heartbeat===200?{status:'active'}:{error:'Call authority denied'},{status:box.heartbeat});
  throw Error('Unexpected request');
 };
 const peer=new CallPeer({id:'fictional',role:'callee'},'fixture',new Stream([audio,video]),{remote(){},state:s=>states.push(s),fatal:m=>fatal.push(m),diagnostics(){}});
 t.after(()=>{peer.close();Object.assign(globalThis,originals);});
 return{peer,audio,video,states,fatal,box,signals};
}

test('lost call authorization pauses media until fresh confirmation, preserving the member’s mute choices',async t=>{
 const {peer,audio,video,states,fatal,box}=fixture(t);await peer.start();await new Promise(resolve=>setImmediate(resolve));
 peer.setMuted('video',true);box.heartbeat=503;await peer.verify();
 assert.deepEqual([audio.enabled,video.enabled],[false,false]);assert.equal(states.at(-1),'reconnecting');assert.deepEqual(fatal,[]);
 peer.setMuted('audio',false);assert.equal(audio.enabled,false);
 box.heartbeat=200;await peer.verify();assert.deepEqual([audio.enabled,video.enabled],[true,false]);assert.equal(states.at(-1),'connected');
 box.heartbeat=403;await peer.verify();assert.ok(audio.stopped&&video.stopped);assert.equal(fatal.length,1);
 box.heartbeat=200;await peer.verify();assert.ok(audio.stopped&&video.stopped);
});

test('a lost signaling response retries the same SDP and id; offline recovery expires and never restarts capture',async t=>{
 const {peer,audio,video,fatal,box,signals}=fixture(t);box.dropSignal=true;await peer.start();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(signals.length,2);assert.deepEqual(signals[0],signals[1]);
 t.mock.timers.enable({apis:['setTimeout']});
 box.heartbeat=503;await peer.verify();assert.equal(audio.enabled,false);
 t.mock.timers.tick(8000);assert.ok(audio.stopped&&video.stopped);assert.match(fatal[0],/could not reconnect/);
});

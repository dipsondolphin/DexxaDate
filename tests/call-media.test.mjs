import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureCallMedia,syntheticCallMedia} from '../src/call-media.ts';
function browser(t,getUserMedia,secure=true){const oldWindow=Object.getOwnPropertyDescriptor(globalThis,'window'),oldNavigator=Object.getOwnPropertyDescriptor(globalThis,'navigator');Object.defineProperty(globalThis,'window',{configurable:true,value:{isSecureContext:secure}});Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia}}});t.after(()=>{if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete globalThis.window;if(oldNavigator)Object.defineProperty(globalThis,'navigator',oldNavigator);else delete globalThis.navigator;});}
test('production call media never uses a synthetic capture source or asks for a camera in a voice call',async t=>{
 const calls=[];let stopped=0;const stream={getTracks:()=>[{stop(){stopped++;}}]};browser(t,async constraints=>{calls.push(constraints);return stream;});assert.equal(syntheticCallMedia,false);assert.equal(calls.length,0,'Importing call controls cannot start capture');const media=await captureCallMedia('voice');assert.equal(calls.length,1);assert.equal(calls[0].video,false);assert.equal(calls[0].audio.echoCancellation,true);media.dispose();assert.equal(stopped,1);
});
test('video capture requests bounded dimensions and frame rate and stops all owned tracks',async t=>{
 let constraints,stopped=0;browser(t,async value=>{constraints=value;return{getTracks:()=>[{stop(){stopped++;}},{stop(){stopped++;}}]};});const media=await captureCallMedia('video');assert.equal(constraints.video.width.max,854);assert.equal(constraints.video.height.max,480);assert.equal(constraints.video.frameRate.max,24);media.dispose();assert.equal(stopped,2);
});
test('permission denial and insecure origins fail without alternate or automatic capture',async t=>{
 let attempts=0;browser(t,async()=>{attempts++;throw Error('Fictional permission denied');});await assert.rejects(captureCallMedia('voice'),/permission denied/);assert.equal(attempts,1);
});
test('an insecure browser cannot request microphone or camera access',async t=>{
 let attempts=0;browser(t,async()=>{attempts++;},false);await assert.rejects(captureCallMedia('video'),/secure browser/);assert.equal(attempts,0);
});

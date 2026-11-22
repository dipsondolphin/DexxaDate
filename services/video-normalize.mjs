import {mkdir,mkdtemp,open,readFile,stat,readdir,rm,chmod} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DomainError} from './domain.mjs';
import {runVideoTool} from './video-tools.mjs';
import {assertVideoOutput} from './video-policy.mjs';
import policy from './media-policy.json' with {type:'json'};

export const videoWorkRoot=()=>path.join(path.dirname(path.resolve(process.env.DB_PATH||'profiles.sqlite')),'video-work');
async function removeWork(directory){const root=path.resolve(videoWorkRoot()),target=path.resolve(directory);if(path.dirname(target)!==root||!path.basename(target).startsWith('job-'))throw Error('Unsafe video work directory');await rm(target,{recursive:true,force:true});}
export async function cleanupVideoWork(){const root=videoWorkRoot();await mkdir(root,{recursive:true,mode:0o700});for(const item of await readdir(root,{withFileTypes:true}))if(item.isDirectory()&&item.name.startsWith('job-')){const dir=path.join(root,item.name);if(Date.now()-(await stat(dir)).mtimeMs>180000)await removeWork(dir);}}
const rate=value=>{const [n,d]=String(value).split('/').map(Number);return d?n/d:n;};
export function describeVideo(data,{output=false}={}){
 const video=data.streams?.filter(s=>s.codec_type==='video'&&!s.disposition?.attached_pic)||[],audio=data.streams?.filter(s=>s.codec_type==='audio')||[];
 if(video.length!==1||audio.length>1||data.streams.length>8||data.streams.some(s=>s.codec_type==='attachment'))throw new DomainError(400,'Use a single video track with at most one audio track');
 const v=video[0],duration=Math.max(Number(data.format?.duration)||0,Number(v.duration)||0,...audio.map(a=>Number(a.duration)||0)),fps=rate(v.avg_frame_rate)||rate(v.r_frame_rate);
 if(!['h264','hevc','vp8','vp9','av1','mpeg4'].includes(v.codec_name)||!Number.isFinite(duration)||duration<=0||duration>30)throw new DomainError(400,'Video introductions must be valid videos of 30 seconds or shorter');
 if(!Number.isSafeInteger(v.width)||!Number.isSafeInteger(v.height)||v.width<32||v.height<32||v.width*v.height>policy.video.maxInputPixels||!Number.isFinite(fps)||fps<=0||fps>policy.video.maxInputFrameRate)throw new DomainError(400,'Use a video up to 9 megapixels and 60 frames per second');
 const container=String(data.format?.format_name||'');if(!container.split(',').some(f=>['mov','mp4','webm','matroska'].includes(f)))throw new DomainError(415,'Use an MP4, MOV or WebM video');
 return{durationSeconds:duration,width:v.width,height:v.height,frameRate:fps,container:container.includes('mp4')?'mp4':container,videoCodec:v.codec_name,audioCodec:audio[0]?.codec_name||null,frames:Number(v.nb_read_frames)||0,...(output?{metadata:data.format?.tags||{}}:{})};
}
export async function probeVideo(file,{signal,cwd,countFrames=false}={}){const raw=await runVideoTool('ffprobe',['-v','error','-max_alloc','134217728','-protocol_whitelist','file,pipe',...(countFrames?['-count_frames']:[]),'-show_format','-show_streams','-of','json',file],{signal,cwd,timeout:15000});try{return JSON.parse(raw);}catch{throw new DomainError(400,'Video metadata could not be verified');}}
export async function removeVideoJobWork(job){if(!/^[a-f0-9-]{36}$/.test(job))return;await cleanupVideoWork();for(const entry of await readdir(videoWorkRoot(),{withFileTypes:true}))if(entry.isDirectory()&&entry.name.startsWith('job-'+job+'-'))await removeWork(path.join(videoWorkRoot(),entry.name));}
export async function normalizeVideo(writeInput,{signal,onPhase=()=>{},jobId}={}){
 await cleanupVideoWork();const prefix=jobId&&/^[a-f0-9-]{36}$/.test(jobId)?'job-'+jobId+'-':'job-';const directory=await mkdtemp(path.join(videoWorkRoot(),prefix));await chmod(directory,0o700);const input=path.join(directory,'input.bin'),output=path.join(directory,'introduction.mp4');
 try{
  const handle=await open(input,'wx',0o600);try{await writeInput(handle);}finally{await handle.close();}
  onPhase('probing');const source=describeVideo(await probeVideo(input,{signal,cwd:directory}));onPhase('compressing');
  const scale="scale=w='if(gte(iw,ih),min(854,iw),min(480,iw))':h='if(gte(iw,ih),min(480,ih),min(854,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=24,format=yuv420p";
  await runVideoTool('ffmpeg',['-hide_banner','-nostdin','-loglevel','error','-xerror','-max_alloc','134217728','-protocol_whitelist','file,pipe','-threads','1','-i',input,'-map','0:v:0','-map','0:a:0?','-sn','-dn','-map_metadata','-1','-map_metadata:s','-1','-map_chapters','-1','-vf',scale,'-filter_threads','1','-c:v','libx264','-preset','veryfast','-b:v','430k','-maxrate','430k','-bufsize','860k','-threads','1','-c:a','aac','-ac','1','-ar','32000','-b:a','48k','-t',String(Math.min(source.durationSeconds,29.9)),'-movflags','+faststart','-metadata:s:v:0','rotate=0','-fs','2200000',output],{signal,cwd:directory,timeout:90000});
  onPhase('verifying');await chmod(output,0o600);const size=(await stat(output)).size;if(size>policy.video.maxOutputBytes)throw new DomainError(413,'The compressed video exceeds 2 MB. Use a simpler or shorter clip.');
  const probed=describeVideo(await probeVideo(output,{signal,cwd:directory,countFrames:true}),{output:true});assertVideoOutput(probed,size);if(probed.frames<1||probed.frames>720)throw new DomainError(400,'Encoded frame count could not be verified');
  const bytes=await readFile(output);return{data:bytes,hash:createHash('sha256').update(bytes).digest('hex'),probe:probed};
 }finally{await removeWork(directory);}
}

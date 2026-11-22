import {mkdir,mkdtemp,writeFile,readFile,stat,readdir,rm,chmod} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runVideoTool} from './video-tools.mjs';
import {voicePolicy,voiceHash} from './voice-store.mjs';
import {DomainError} from './domain.mjs';
const workRoot=()=>path.join(path.dirname(path.resolve(process.env.DB_PATH||'relationships.sqlite')),'voice-work');
async function removeWork(dir){if(path.dirname(path.resolve(dir))!==path.resolve(workRoot())||!path.basename(dir).startsWith('clip-'))throw Error('Unsafe audio work path');await rm(dir,{recursive:true,force:true});}
const activeWork=new Set();
const workPrefix=account=>account?'clip-'+createHash('sha256').update(account).digest('hex')+'-':'clip-';
export async function cleanupVoiceWork({account}={}){
 const root=workRoot();
 await mkdir(root,{recursive:true,mode:0o700});
 for(const item of await readdir(root,{withFileTypes:true})){
  if(!item.isDirectory()||!item.name.startsWith(workPrefix(account)))continue;
  const dir=path.join(root,item.name);
  if(activeWork.has(dir))continue;
  try{
   if(account||Date.now()-(await stat(dir)).mtimeMs>120000)await removeWork(dir);
  }catch(cause){if(cause.code!=='ENOENT')throw cause;}
 }
}
export function describeVoice(data,{output=false,strict=false,mime}={}){
 const streams=data.streams||[],audio=streams[0],formats=String(data.format?.format_name||'').split(',');
 if(streams.length!==1||audio?.codec_type!=='audio'||!['opus','aac','vorbis','pcm_s16le','pcm_s24le','pcm_f32le','pcm_u8'].includes(audio.codec_name)||!Number.isSafeInteger(audio.channels)||audio.channels<1||audio.channels>2||!Number.isFinite(Number(audio.sample_rate))||Number(audio.sample_rate)<8000||Number(audio.sample_rate)>96000||!formats.some(f=>['wav','ogg','matroska','webm','mov','mp4'].includes(f)))throw new DomainError(400,'Choose a valid single-track voice recording without video');
 const duration=Number(data.format?.duration||audio.duration)||0;
 const format={'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'mp4','audio/wav':'wav','audio/x-wav':'wav'}[mime];
 if(mime&&!formats.includes(format))throw new DomainError(400,'Audio bytes do not match the selected file type');
 if(duration<0||duration>voicePolicy.seconds+(output&&!strict?0.05:0))throw new DomainError(400,'Voice recordings must be 30 seconds or shorter');
 if(strict&&!output&&duration>0&&duration<.15)throw new DomainError(400,'The voice introduction is too short');
 if(output&&(audio.codec_name!=='aac'||audio.channels!==1||Number(audio.sample_rate)!==24000||duration<.15))throw new DomainError(400,'Voice output could not be verified');
 return{duration,channels:audio.channels,sampleRate:Number(audio.sample_rate),codec:audio.codec_name};
}
const options=['-v','error','-max_alloc','33554432','-protocol_whitelist','file,pipe','-format_whitelist','wav,ogg,matroska,webm,mov'];
async function probe(file,dir,signal){const raw=await runVideoTool('ffprobe',[...options,'-show_format','-show_streams','-of','json',file],{cwd:dir,signal,timeout:5000});try{return JSON.parse(raw);}catch{throw new DomainError(400,'Voice metadata could not be read');}}
export async function normalizeVoice(raw,{signal,account,strict=false,mime}={}){
 await cleanupVoiceWork();
 const dir=await mkdtemp(path.join(workRoot(),workPrefix(account)));
 activeWork.add(dir);
 const input=path.join(dir,'input.bin'),output=path.join(dir,'voice.m4a');
 try{
  await chmod(dir,0o700);
  await writeFile(input,raw,{flag:'wx',mode:0o600});describeVoice(await probe(input,dir,signal),{strict,mime});
  await runVideoTool('ffmpeg',['-hide_banner','-nostdin','-loglevel','error','-xerror',...options.slice(2),'-threads','1','-i',input,'-map','0:a:0','-vn','-sn','-dn','-map_metadata','-1','-map_metadata:s','-1','-map_chapters','-1','-filter_threads','1','-c:a','aac','-ac','1','-ar','24000','-b:a','24k','-t','31','-fs',String(voicePolicy.output+10000),'-movflags','+faststart',output],{signal,cwd:dir,timeout:12000});
  await chmod(output,0o600);const size=(await stat(output)).size;if(size>voicePolicy.output||size<100)throw new DomainError(413,'Compressed audio must be 256 KB or smaller');
  const info=describeVoice(await probe(output,dir,signal),{output:true,strict}),data=await readFile(output);return{data,hash:voiceHash(data),duration:info.duration};
 }catch(e){if(e.status===409||e.status===503)throw new DomainError(e.status,'Audio processing is unavailable or was canceled. Please try again.');if(e.status===400&&/video/i.test(e.message))throw new DomainError(400,'This recording could not be safely decoded');if(e.status)throw e;throw new DomainError(400,'This recording could not be processed safely');}
 finally{try{await removeWork(dir);}finally{activeWork.delete(dir);}}
}

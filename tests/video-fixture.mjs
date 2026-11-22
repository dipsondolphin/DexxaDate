import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {runVideoTool} from '../services/video-tools.mjs';
export async function videoFixture(directory,{name='source',duration=2,width=1280,height=720,rate=30,audio=true,format='mp4'}={}){
 const file=path.join(directory,name+'.'+format),args=['-hide_banner','-nostdin','-loglevel','error','-f','lavfi','-i',`testsrc2=size=${width}x${height}:rate=${rate}`];
 if(audio)args.push('-f','lavfi','-i','sine=frequency=440:sample_rate=32000');args.push('-t',String(duration),'-c:v',format==='webm'?'libvpx-vp9':'libx264','-threads','1');if(format==='mp4')args.push('-preset','ultrafast');else args.push('-deadline','realtime','-cpu-used','8');if(audio)args.push('-c:a',format==='webm'?'libopus':'aac');args.push('-metadata','comment=PRIVATE ORIGINAL VIDEO METADATA','-metadata:s:v:0','handler_name=PRIVATE STREAM VIDEO METADATA','-y',file);await runVideoTool('ffmpeg',args,{timeout:60000});return{file,bytes:await readFile(file)};
}

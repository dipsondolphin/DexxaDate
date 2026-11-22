import policy from './media-policy.json' with {type:'json'};
import {DomainError} from './domain.mjs';
// Apply to actual encoded bytes and server-probed output, never client-supplied metadata.
export function assertVideoOutput(probe,bytes){const p=policy.video;
 if(!Number.isSafeInteger(bytes)||bytes<1||bytes>p.maxOutputBytes)throw new DomainError(413,'Compressed video must be no larger than 2 MB');
 if(!probe||!Number.isFinite(probe.durationSeconds)||probe.durationSeconds<=0||probe.durationSeconds>p.maxDurationSeconds)throw new DomainError(400,'Video introductions must be 30 seconds or shorter');
 if(![probe.width,probe.height].every(n=>Number.isSafeInteger(n)&&n>0)||Math.min(probe.width,probe.height)>p.maxShortEdge||Math.max(probe.width,probe.height)>p.maxLongEdge||!Number.isFinite(probe.frameRate)||probe.frameRate<=0||probe.frameRate>p.maxFrameRate)throw new DomainError(400,'Video output must fit within 480p and 24 frames per second');
 if(probe.container!==p.container||probe.videoCodec!==p.videoCodec||probe.audioCodec!==null&&probe.audioCodec!==p.audioCodec)throw new DomainError(415,'Use MP4 with H.264 video and optional AAC audio');return true;
}

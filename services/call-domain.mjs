import {createHmac,createHash} from 'node:crypto';
import {isIP} from 'node:net';
import {DomainError} from './domain.mjs';
export const callNoticeVersion='call-consent-2026-11-06';
export const activeCallStates=['ringing','connecting','active'];
export const callSessionHash=sid=>createHash('sha256').update(sid).digest('hex');
export function callConfig(env=process.env){
 const mode=env.CALLS_MODE||'off';let origin='',local=false;
 try{const u=new URL(env.CALLS_PUBLIC_URL||'');local=['127.0.0.1','localhost','[::1]'].includes(u.hostname);if(!u.username&&!u.password&&!u.hash&&!u.search&&u.pathname==='/'&&(u.protocol==='https:'||mode==='test'&&local&&u.protocol==='http:'))origin=u.origin;}catch{}
 const turnUrls=(env.CALLS_TURN_URLS||'').split(',').map(s=>s.trim()).filter(Boolean),turnSecret=env.CALLS_TURN_SECRET||'';
 const urlsValid=turnUrls.length>0&&turnUrls.length<=4&&turnUrls.every(value=>{const m=value.match(/^(turns?):([a-z0-9.-]+):([0-9]{2,5})\?transport=(udp|tcp)$/i);return m&&Number(m[3])<=65535&&Number(m[3])>0&&!(m[1]==='turns'&&m[4]!=='tcp')&&!isIP(m[2])&&m[2].includes('.')&&!/(^localhost$|\.local$|\.internal$)/i.test(m[2])&&m[2]!==new URL(origin||'https://invalid').hostname;});
 const relayReady=Boolean(urlsValid&&turnSecret.length>=48&&turnSecret.length<=256&&env.CALLS_TURN_SEPARATE_CONFIRMED==='true'&&env.CALLS_TURN_VALIDATED==='true');
 const testDirect=mode==='test'&&local&&env.CALLS_TEST_DIRECT_ENABLED==='true',enabled=Boolean(origin&&(mode==='live'&&env.CALLS_LIVE_ENABLED==='true'&&relayReady||mode==='test'&&local&&(testDirect||relayReady)));
 return{mode,origin,enabled,relayReady,turnUrlsValid:Boolean(urlsValid),directAvailable:enabled&&(testDirect||env.CALLS_DIRECT_ENABLED==='true'),turnUrls,turnSecret};
}
export function callCapabilities(config){return{mode:config.mode,enabled:config.enabled,relayAvailable:config.enabled&&config.relayReady,directAvailable:config.directAvailable,noticeVersion:callNoticeVersion,maxDurationSeconds:1800,womanInitiates:true,recordsMedia:false};}
export function turnConfiguration(config,call,side,now=Date.now()){
 const direct=call.caller_direct&&call.callee_direct;if(!config.enabled||!direct&&!config.relayReady)throw new DomainError(503,'Calling is not activated');
 const expires=Math.floor(Math.min(now+1860000,call.hard_end+60000)/1000),username=expires+':'+call.id+':'+side,credential=createHmac('sha1',config.turnSecret).update(username).digest('base64');
 return{iceTransportPolicy:direct?'all':'relay',iceServers:config.relayReady?[{urls:config.turnUrls,username,credential}]:[],expiresAt:expires*1000};
}
export function validateDescription(kind,type,sdp,relayOnly){
 if(!['offer','answer'].includes(type)||typeof sdp!=='string'||Buffer.byteLength(sdp)>48000||!sdp.startsWith('v=0\r\n')||sdp.includes('\0'))throw new DomainError(400,'Invalid call description');
 const lines=sdp.split(/\r?\n/),media=lines.filter(s=>s.startsWith('m='));
 if(!media.length||!media.some(s=>s.startsWith('m=audio '))||media.some(s=>!/^m=(audio|video) \d+ UDP\/TLS\/RTP\/SAVPF \d/.test(s))||kind==='voice'&&media.some(s=>s.startsWith('m=video '))||kind==='video'&&!media.some(s=>s.startsWith('m=video '))||!lines.some(s=>/^a=fingerprint:sha-256 (?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(s))||!lines.some(s=>/^a=ice-ufrag:[A-Za-z0-9+/]{4,256}$/.test(s))||!lines.some(s=>/^a=ice-pwd:[A-Za-z0-9+/]{22,256}$/.test(s)))throw new DomainError(400,'An encrypted audio/video-only call description is required');
 const candidates=lines.filter(s=>s.startsWith('a=candidate:'));if(candidates.length>100)throw new DomainError(400,'Too many call candidates');
 if(relayOnly&&candidates.some(s=>!/(?:^| )typ relay(?: |$)/.test(s)))throw new DomainError(400,'Private calls accept relay candidates only');
 return relayOnly?sdp.replace(/ raddr \S+ rport \d+/g,' raddr 0.0.0.0 rport 0'):sdp;
}

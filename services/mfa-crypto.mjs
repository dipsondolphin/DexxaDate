import {createHmac,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {DomainError} from './domain.mjs';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes){let bits=0,value=0,out='';for(const byte of bytes){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=alphabet[(value<<(5-bits))&31];return out;}
function decode(value){let bits=0,acc=0;const out=[];for(const c of value){const n=alphabet.indexOf(c);if(n<0)throw new Error('Invalid secret encoding');acc=(acc<<5)|n;bits+=5;if(bits>=8){out.push((acc>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);}
export function hotp(secret,counter,digits=6){const step=Buffer.alloc(8);step.writeBigUInt64BE(BigInt(counter));const mac=createHmac('sha1',decode(secret)).update(step).digest(),offset=mac[mac.length-1]&15;return String((mac.readUInt32BE(offset)&0x7fffffff)%10**digits).padStart(digits,'0');}
export function totpStep(secret,code,lastStep=-1,now=Date.now()){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const current=Math.floor(now/30000);for(const step of [current,current-1,current+1])if(step>lastStep&&step>=0&&timingSafeEqual(Buffer.from(hotp(secret,step)),Buffer.from(code)))return step;return null;
}
export function mfaKey(){const value=process.env.MFA_ENCRYPTION_KEY;if(!/^[a-fA-F0-9]{64}$/.test(value||''))throw new DomainError(503,'MFA encryption key is not configured');return Buffer.from(value,'hex');}
export function sealSecret(account,secret){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',mfaKey(),iv);cipher.setAAD(Buffer.from(account));const data=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]);return[iv,cipher.getAuthTag(),data].map(v=>v.toString('base64url')).join('.');}
export function openSecret(account,value){const key=mfaKey();try{const [iv,tag,data,...extra]=value.split('.').map(v=>Buffer.from(v,'base64url'));if(extra.length||iv.length!==12||tag.length!==16)throw Error();const decipher=createDecipheriv('aes-256-gcm',key,iv);decipher.setAAD(Buffer.from(account));decipher.setAuthTag(tag);return Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8');}catch{throw new DomainError(503,'MFA secret cannot be opened. Contact the server operator.');}}

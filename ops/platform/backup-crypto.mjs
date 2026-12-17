import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {open,appendFile,unlink} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
const magic=Buffer.from('DXXBKP01');
function secret(hex){if(!/^[a-f0-9]{64}$/i.test(hex??''))throw Error('A separate 32-byte backup encryption key is required');return Buffer.from(hex,'hex');}
export async function encryptBackup(source,file,hex){
 const key=secret(hex),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(magic);
 const handle=await open(file,'wx',0o600),output=handle.createWriteStream();
 try{output.write(Buffer.concat([magic,iv]));await pipeline(source,cipher,output);await appendFile(file,cipher.getAuthTag());}
 catch(error){await unlink(file).catch(()=>{});throw error;}
}
export async function decryptBackup(file,output,hex){
 const key=secret(hex),handle=await open(file,'r');
 let size,header=Buffer.alloc(20),tag=Buffer.alloc(16);
 try{size=(await handle.stat()).size;if(size<36)throw Error('Invalid encrypted backup');await handle.read(header,0,20,0);await handle.read(tag,0,16,size-16);}
 finally{await handle.close();}
 if(!header.subarray(0,8).equals(magic))throw Error('Invalid encrypted backup format');
 const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(8));decipher.setAAD(magic);decipher.setAuthTag(tag);
 const target=await open(output,'wx',0o600);
 try{await pipeline(size===36?Readable.from([]):createReadStream(file,{start:20,end:size-17}),decipher,target.createWriteStream());}
 catch(error){await unlink(output).catch(()=>{});throw error;}
}

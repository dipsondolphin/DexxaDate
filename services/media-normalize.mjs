import sharp from 'sharp';
import {DomainError} from './domain.mjs';
import {mediaLimits} from './media-store.mjs';
sharp.cache({memory:16,files:0,items:20});sharp.concurrency(1);
export async function normalizePhoto(raw,type){
 const format={'image/jpeg':'jpeg','image/png':'png','image/webp':'webp'}[type];
 if(!format)throw new DomainError(415,'Choose a JPG, PNG or non-animated WebP photo');
 if(!raw.length||raw.length>mediaLimits.input)throw new DomainError(413,'Photos must be no larger than 4 MiB');
 const signature=raw.subarray(0,3).equals(Buffer.from([255,216,255]))?'jpeg':raw.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png':raw.toString('ascii',0,4)==='RIFF'&&raw.toString('ascii',8,12)==='WEBP'?'webp':null;
 if(signature!==format)throw new DomainError(400,'Use a valid photo with the correct file type; this photo could not be safely decoded');
 try{
  const image=sharp(raw,{limitInputPixels:mediaLimits.pixels,failOn:'warning',animated:true});
  const info=await image.metadata();
  if(info.format!==format||(info.pages||1)!==1||!info.width||!info.height||info.width<128||info.height<128)throw new DomainError(400,'Use a still photo at least 128 pixels wide and tall with the correct file type');
  const {data,info:out}=await image.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).flatten({background:'#18131f'}).webp({quality:80,effort:3}).timeout({seconds:8}).toBuffer({resolveWithObject:true});
  if(data.length>mediaLimits.output)throw new DomainError(413,'This photo is too complex to store safely. Choose a smaller photo.');
  return{data,width:out.width,height:out.height};
 }catch(e){if(e.status)throw e;throw new DomainError(400,'This photo could not be safely decoded. Use a valid still JPG, PNG or WebP under 12 megapixels.');}
}

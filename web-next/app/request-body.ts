export class BodyLimitError extends Error {}
export async function readBoundedText(request:Request,limit:number){
 const reader=request.body?.getReader();if(!reader)return '';
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>limit)throw new BodyLimitError('Request exceeds limit');chunks.push(part.value);}
  return Buffer.concat(chunks).toString('utf8');
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

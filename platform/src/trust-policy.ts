import { ServiceUnavailableException } from '@nestjs/common';
import { BillingEnvironment } from '@prisma/client';
export function trustEnvironment():BillingEnvironment {
  const mode=process.env.TRUST_ENVIRONMENT;
  if(mode!=='SANDBOX'&&mode!=='LIVE')throw new ServiceUnavailableException('Verification is temporarily unavailable');
  return mode;
}
export async function responseBytes(response:Response,limit:number){
  const reader=response.body?.getReader();
  if(!reader)throw Error('Photo unavailable');
  const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const item=await reader.read();if(item.done)break;size+=item.value.length;if(size>limit)throw Error('Photo exceeds limit');chunks.push(item.value);}
    return Buffer.concat(chunks);
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

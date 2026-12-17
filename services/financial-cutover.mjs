import {DomainError} from './domain.mjs';
import {sign} from './runtime.mjs';
import {platformOrigin} from './platform-gateway.mjs';

export const cutoverMode=process.env.CORE_FINANCIAL_MODE||'legacy';
if(!['legacy','frozen','platform'].includes(cutoverMode))throw Error('Invalid core financial mode');
export const platformFinancial=cutoverMode==='platform';
const statusAccount='00000000-0000-4000-8000-000000000000';

export async function initializeFinancialMode(db){
 db.exec('CREATE TABLE IF NOT EXISTS core_financial_runtime(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL,switched INTEGER NOT NULL)');
 const previous=db.prepare('SELECT * FROM core_financial_runtime WHERE id=1').get();
 if(platformFinancial||cutoverMode==='legacy'&&previous?.switched){
  const status=await financialCall('financial-cutover-service','status','cutover-status',statusAccount);
  if(status?.active!==platformFinancial)throw Error('Configured financial service does not match the active authority');
 }
 db.prepare('INSERT INTO core_financial_runtime VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET mode=excluded.mode,switched=max(switched,excluded.switched)').run(cutoverMode,Number(platformFinancial));
}

export async function financialCall(service,route,scope,account,body={}){
 try{
  const response=await fetch(platformOrigin()+'/internal/financial-cutover/'+route,{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+sign({sub:service,scope,account,exp:Math.floor(Date.now()/1000)+30})},
   body:JSON.stringify(body),
  });
  if(response.status===400)throw new DomainError(400,'Refresh the credit history and try again.');
  if(!response.ok)throw Error();
  return await response.json();
 }catch(error){throw error.status?error:new DomainError(503,'Membership or credits are temporarily unavailable. Please try again.');}
}

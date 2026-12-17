import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import Redis from 'ioredis';
const platform=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(platform,'..');
if(!process.env.PRICING_TEST_DATABASE_URL||!process.env.BILLING_REDIS_URL||!process.env.TRUST_TEST_REDIS_URL)
 throw Error('Configure disposable PostgreSQL and private test Redis URLs');
const env={...process.env,DATABASE_URL:process.env.PRICING_TEST_DATABASE_URL};
async function checkRedis(name){
 let client;
 try{
  client=new Redis(process.env[name],{lazyConnect:true,enableOfflineQueue:false,connectTimeout:1500,commandTimeout:1500,maxRetriesPerRequest:0,retryStrategy:()=>null});
  client.on('error',()=>{});await client.connect();if(await client.ping()!=='PONG')throw Error();
 }catch{throw Error('Disposable Redis is unavailable for '+name+'. Start the isolated test dependency before running acceptance.');}
 finally{client?.disconnect();}
}
await Promise.all(['BILLING_REDIS_URL','TRUST_TEST_REDIS_URL'].map(checkRedis));
async function run(args){await new Promise((ok,fail)=>{const child=spawn(process.execPath,args,{cwd:platform,env,stdio:'inherit'});child.on('error',fail);child.on('exit',code=>code===0?ok():fail(Error('Test command failed')));});}
for(const command of [['validate'],['migrate','deploy'],['migrate','deploy'],...['seed','seed','verify'].map(file=>['db','execute','--file','prisma/'+file+'.sql'])])
 await run(['node_modules/prisma/build/index.js',...command,'--schema','prisma']);
await run(['node_modules/jest/bin/jest.js','--runInBand','--testMatch','**/tests/*.integration.cjs','**/tests/*.test.cjs']);
await run(['--test',resolve(root,'ops/platform/backup-crypto.test.mjs'),resolve(root,'ops/platform/backup-sql.integration.test.mjs')]);

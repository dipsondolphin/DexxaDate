import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
const platform=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(platform,'..');
if(!process.env.PRICING_TEST_DATABASE_URL||!process.env.BILLING_REDIS_URL||!process.env.TRUST_TEST_REDIS_URL)
 throw Error('Configure disposable PostgreSQL and private test Redis URLs');
const env={...process.env,DATABASE_URL:process.env.PRICING_TEST_DATABASE_URL};
async function run(args){await new Promise((ok,fail)=>{const child=spawn(process.execPath,args,{cwd:platform,env,stdio:'inherit'});child.on('error',fail);child.on('exit',code=>code===0?ok():fail(Error('Test command failed')));});}
for(const command of [['validate'],['migrate','deploy'],['migrate','deploy'],...['seed','seed','verify'].map(file=>['db','execute','--file','prisma/'+file+'.sql'])])
 await run(['node_modules/prisma/build/index.js',...command,'--schema','prisma']);
await run(['node_modules/jest/bin/jest.js','--runInBand','--testMatch','**/tests/*.integration.cjs','**/tests/*.test.cjs']);
await run(['--test',resolve(root,'ops/platform/backup-crypto.test.mjs'),resolve(root,'ops/platform/backup-sql.integration.test.mjs')]);

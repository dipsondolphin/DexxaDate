import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const settings=process.env;
const failed=[];
const pending=[];

function run(label,args){
  console.log('\n'+label);
  const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'});
  if(result.error || result.status!==0) failed.push(label);
}

const tests=readdirSync(path.join(root,'tests')).filter(name=>name.endsWith('.test.mjs')).sort();
if(!tests.length) throw Error('No release tests found');
run('Automated regression suite',['--test','--test-concurrency=1',...tests.map(name=>path.join('tests',name))]);
run('Seven-store fixture restore',['scripts/restore-drill.mjs','--fixture']);
if(settings.DEXXADATE_RESTORED_DIR && settings.DEXXADATE_CURRENT_AUTH && settings.DEXXADATE_ERASURE_JOB){
  run('Restored QA erasure receipts',['scripts/check-restored-erasures.mjs',settings.DEXXADATE_RESTORED_DIR,settings.DEXXADATE_CURRENT_AUTH,'--require-job',settings.DEXXADATE_ERASURE_JOB]);
}else pending.push('Restored QA erasure receipts');

if(settings.DEXXADATE_LAN_ORIGIN){
  run('LAN deployment',['scripts/check-core-release.mjs',settings.DEXXADATE_LAN_ORIGIN,'--stage','lan']);
}else pending.push('LAN deployment');
if(settings.DEXXADATE_SANDBOX_ORIGIN){
  run('Public sandbox deployment',['scripts/check-core-release.mjs',settings.DEXXADATE_SANDBOX_ORIGIN,'--stage','sandbox']);
}else pending.push('Public sandbox deployment');
if(settings.DEXXADATE_SANDBOX_ENV){
  run('Sandbox provider configuration',['scripts/provider-preflight.mjs','--env-file',settings.DEXXADATE_SANDBOX_ENV,'--core','sandbox']);
}else pending.push('Sandbox provider configuration');

console.log('\nFailed checks:',failed.join(', ') || 'none');
console.log('Missing test inputs:',pending.join(', ') || 'none');
console.log('Record end-to-end results against docs/FINAL-ACCEPTANCE.md.');
process.exitCode=failed.length?1:pending.length?2:0;

import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {coreProviderIds, providerIds, providerPreflight} from '../services/provider-preflight.mjs';

const renderCompose = promisify(execFile);
const usage = 'Usage: node scripts/provider-preflight.mjs [--json] [--compose] [--env-file PATH] [--require PROVIDER,PROVIDER | --core sandbox|production [--https-edge]]';

function parse(args) {
  const options = {json:false,compose:false};
  const seen = new Set();
  for (let index=0;index<args.length;index++) {
    const flag=args[index];
    if (seen.has(flag)) throw Error();
    seen.add(flag);
    if (flag==='--json') options.json=true;
    else if (flag==='--compose') options.compose=true;
    else if (flag==='--https-edge') options.httpsEdge=true;
    else if (flag==='--env-file'||flag==='--require'||flag==='--core') {
      const value=args[++index];
      if (!value || value.startsWith('-')) throw Error();
      if (flag==='--env-file') options.envFile=value;
      else if (flag==='--core') {
        if (!['sandbox','production'].includes(value)) throw Error();
        options.coreStage=value;
      }
      else {
        options.required=value.split(',');
        if (options.required.some(id=>!providerIds.includes(id)) ||
            new Set(options.required).size!==options.required.length) throw Error();
      }
    } else throw Error();
  }
  if (options.coreStage && options.required) throw Error();
  if (options.httpsEdge && (!options.compose || !options.coreStage)) throw Error();
  if (options.coreStage) options.required=coreProviderIds;
  return options;
}

async function main(args) {
  if (args.length===1&&args[0]==='--help') {
    console.log(usage);
    console.log('Provider IDs: '+providerIds.join(', '));
    return 0;
  }
  let options;
  try {options=parse(args);}
  catch {console.error(usage);return 2;}

  let result;
  try {
    if (options.compose) {
      const flags=options.envFile ? ['--env-file',options.envFile] : [];
      const {stdout}=await renderCompose('docker',['compose',...flags,'config','--format','json'],{
        maxBuffer:4*1024*1024,timeout:15000,windowsHide:true,
      });
      const {services}=JSON.parse(stdout);
      if (!services || typeof services!=='object' || Array.isArray(services)) throw Error();
      result=providerPreflight({services,required:options.required,coreStage:options.coreStage,httpsEdge:options.httpsEdge});
    } else {
      if (options.envFile) process.loadEnvFile(options.envFile);
      result=providerPreflight({env:process.env,required:options.required,coreStage:options.coreStage});
    }
  } catch {
    console.error(options.compose?'Could not read the resolved Docker Compose configuration.':'Could not read the provider configuration.');
    return 2;
  }

  if (options.json) console.log(JSON.stringify(result,null,2));
  else {
    if(options.coreStage) console.log('Solace core release · '+options.coreStage);
    console.log(result.ok?'Required provider configuration checks passed.':'Required provider configuration checks need attention.');
    for (const provider of result.providers) {
      console.log(provider.id+'  '+provider.state+(provider.required?' (required)':''));
      if (provider.issues.length) console.log('  Check '+provider.issues.join(', '));
    }
    console.log('Compose service wiring: '+result.wiring.state);
    for (const {check,field} of result.wiring.issues) console.log('  '+check+(field?' '+field:''));
    console.log('Live provider and network verification is separate.');
  }
  return result.ok?0:1;
}

process.exitCode=await main(process.argv.slice(2));

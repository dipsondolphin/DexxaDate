#!/usr/bin/env node
import {spawn,execFile} from 'node:child_process';
import {promisify,parseArgs,parseEnv} from 'node:util';
import {readFile,writeFile,mkdir,chmod,mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {encryptBackup,decryptBackup} from './backup-crypto.mjs';
import {snapshotPrefix,fingerprintSelect} from './backup-sql.mjs';
const exec=promisify(execFile),root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const {values}=parseArgs({options:{'config-dir':{type:'string'},rehearse:{type:'boolean',default:false},
 'public-sandbox':{type:'boolean',default:false},'public-production':{type:'boolean',default:false}}});
if(!values['config-dir'])throw Error('Provide --config-dir');
if(values['public-sandbox']&&values['public-production'])throw Error('Choose one public backup environment');
const publicStage=values['public-production']?'production':values['public-sandbox']?'sandbox':null;
const environment=publicStage==='production'?'LIVE':'SANDBOX';
const config=resolve(values['config-dir']),settings=parseEnv(await readFile(resolve(config,'compose.env'),'utf8')),
      runtime=parseEnv(await readFile(resolve(config,'platform.env'),'utf8'));
if(runtime.BILLING_ENVIRONMENT!==environment||runtime.TRUST_ENVIRONMENT!==environment||resolve(settings.PLATFORM_CONFIG_DIR)!==config)throw Error('Use the matching private stage configuration');
const project=publicStage?`dexxa-${publicStage}-platform`:'dexxadate-platform-preview';
if(publicStage&&settings.CORE_SERVICES_NETWORK!==`dexxa-${publicStage}-core_services`)throw Error('Use the matching public stage core network');
const compose=['compose','--project-name',project,'--env-file',resolve(config,'compose.env'),
 '--project-directory',root,'-f',resolve(root,'compose.platform.yaml'),
 ...(publicStage?['-f',resolve(root,'compose.platform.public.yaml')]:[])];
async function docker(args){try{return (await exec('docker',args,{timeout:120000,maxBuffer:1024*1024})).stdout.trim();}catch{throw Error('Docker backup operation failed');}}
function streamCommand(args){const child=spawn('docker',args,{stdio:['pipe','pipe','pipe']});child.stderr.resume();const done=once(child,'close').then(([code])=>{if(code!==0)throw Error('Database stream operation failed');});done.catch(()=>{});return {child,done};}
const psql=(id,sql)=>docker(['exec',id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','solace_platform','-d','solace_platform','-c',sql]);
async function fingerprint(id,snapshot){
 const begin=snapshotPrefix(snapshot);
 const tables=(await psql(id,begin+"SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename;ROLLBACK;")).split('\n').filter(Boolean);
 return (await psql(id,begin+fingerprintSelect(tables)+';ROLLBACK;')).split('\n').filter(Boolean).map(line=>JSON.parse(line)).sort((a,b)=>a.table.localeCompare(b.table));
}
async function sha(file){const hash=createHash('sha256');for await(const part of createReadStream(file))hash.update(part);return hash.digest('hex');}
async function backup(){
 const id=await docker([...compose,'ps','-q','platform-db']);if(!/^[a-f0-9]{12,64}$/.test(id))throw Error('The selected database must be running');
 const directory=resolve(config,'../backups');await mkdir(directory,{recursive:true,mode:0o700});await chmod(directory,0o700);
 const base='platform-'+Date.now()+'-'+randomUUID(),file=resolve(directory,base+'.pgdump.aesgcm'),metadata=resolve(directory,base+'.json');
 const session=streamCommand(['exec','-i',id,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','solace_platform','-d','solace_platform']);
 const lines=createInterface({input:session.child.stdout}),iterator=lines[Symbol.asyncIterator]();
 let snapshot,dump;
 const timer=setTimeout(()=>session.child.kill('SIGTERM'),180000);timer.unref();
 session.child.stdin.write('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;SELECT pg_export_snapshot();\n');
 try{
  const next=await iterator.next();snapshot=next.value;
  if(typeof snapshot!=='string'||! /^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{8}-\d+$/.test(snapshot))throw Error('Consistent database snapshot was not exported');
  dump=streamCommand(['exec',id,'pg_dump','-U','solace_platform','-d','solace_platform','--format=custom','--no-owner','--no-privileges','--snapshot='+snapshot]);
  dump.child.stdin.end();
  await Promise.all([encryptBackup(dump.child.stdout,file,runtime.PLATFORM_BACKUP_KEY),dump.done]);
  const proof=await fingerprint(id,snapshot);
  session.child.stdin.end('ROLLBACK;\n\\q\n');await session.done;
  const record={format:1,project,release:settings.PLATFORM_RELEASE,createdAt:new Date().toISOString(),
   ciphertextSha256:await sha(file),fingerprint:proof};
  await writeFile(metadata,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('PASS consistent encrypted PostgreSQL backup ('+proof.length+' tables).');
  return {file,record};
 }finally{clearTimeout(timer);if(dump?.child.exitCode===null)dump.child.kill('SIGTERM');await dump?.done.catch(()=>{});lines.close();if(session.child.exitCode===null)session.child.kill('SIGTERM');await session.done.catch(()=>{});}
}
async function rehearse(saved){
 const database=await docker([...compose,'ps','-q','platform-db']);
 const image=JSON.parse(await docker(['inspect','--format','{{json .Config.Image}}',database]));
 const tag=randomUUID(),name='dexxadate-restore-'+tag,folder=await mkdtemp(resolve(config,'../restore-'));
 await chmod(folder,0o700);const plain=resolve(folder,'authenticated.dump');let started=false;
 try{
  if(await sha(saved.file)!==saved.record.ciphertextSha256)throw Error('Encrypted backup checksum changed');
  await decryptBackup(saved.file,plain,runtime.PLATFORM_BACKUP_KEY);
  await docker(['run','--detach','--name',name,'--label','dexxadate.restore.drill='+tag,'--network','none','--memory','512m',
   '--tmpfs','/var/lib/postgresql/data:rw,noexec,nosuid,size=384m','--env','POSTGRES_USER=solace_platform','--env','POSTGRES_DB=solace_platform',
   '--env','POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password','--mount','type=bind,src='+resolve(config,'postgres-password')+',dst=/run/secrets/postgres_password,readonly',image]);started=true;
  let ready=false;for(let n=0;n<60;n++){try{await docker(['exec',name,'pg_isready','-U','solace_platform','-d','solace_platform']);ready=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
  if(!ready)throw Error('Isolated restore database did not become ready');
  const restore=streamCommand(['exec','-i',name,'pg_restore','-U','solace_platform','-d','solace_platform','--no-owner','--no-privileges','--exit-on-error']);
  createReadStream(plain).pipe(restore.child.stdin);await restore.done;
  const restored=await fingerprint(name);
  if(JSON.stringify(restored)!==JSON.stringify(saved.record.fingerprint))throw Error('Restored table fingerprints did not match the exported snapshot');
  const receipt={verified:true,isolated:true,tableCount:restored.length,backupSha256:saved.record.ciphertextSha256,checkedAt:new Date().toISOString()};
  await writeFile(saved.file+'.restore.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log('PASS authenticated isolated restore; all table row counts and SHA-256 fingerprints matched.');
 }finally{
  if(started){const label=await docker(['inspect','--format','{{index .Config.Labels "dexxadate.restore.drill"}}',name]);if(label!==tag)throw Error('Restore cleanup identity changed');await docker(['rm','--force',name]);}
  await unlink(plain).catch(()=>{});await rmdir(folder).catch(()=>{});
 }
}
try{const saved=await backup();if(values.rehearse)await rehearse(saved);}
catch{console.error('Backup/restore verification failed. Review Docker access, storage, the saved key and database health.');process.exitCode=1;}

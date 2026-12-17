#!/usr/bin/env python3
"""Additive LAN preview installer; run with Docker privileges. No legacy containers are changed."""
import argparse, hashlib, ipaddress, json, os, pathlib, shutil, socket, stat, subprocess, sys, tempfile, time
from prepare import parse_env

PROJECT = 'dexxadate-platform-preview'
REQUIRED = ['postgres-password','redis.conf','platform.env','portal.env','compose.env']
DISABLED = ['PHOTO_VERIFICATION_ENABLED','ID_VERIFICATION_ENABLED','TRUST_DEDUP_ENABLED','DOJAH_ENABLED','SMILE_ENABLED',
            'SUMSUB_ENABLED','STRIPE_ENABLED','PADDLE_ENABLED','FLUTTERWAVE_ENABLED','REVENUECAT_ENABLED','BILLING_REMINDERS_ENABLED']

def run(args, capture=False, timeout=1800):
    result = subprocess.run(args, check=True, timeout=timeout, text=True, stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else ''

def deployment_status(config, values, status, **details):
    # Publish only a sanitized result so SSH can verify completion without Docker access.
    record = {'status':status,'release':values['PLATFORM_RELEASE'],'checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),**details}
    descriptor, name = tempfile.mkstemp(prefix='.deployment-status-',dir=config.parent)
    try:
        with os.fdopen(descriptor,'w') as output: json.dump(record,output,indent=2)
        os.chmod(name,0o644)
        os.replace(name,config.parent/'deployment-status.json')
    finally:
        if os.path.exists(name): os.unlink(name)

def config_values(config):
    if config.is_symlink() or not config.is_dir(): raise ValueError('Use the private configuration directory')
    if os.name != 'nt' and stat.S_IMODE(config.stat().st_mode) & 0o077: raise ValueError('Configuration directory must have mode 0700')
    for name in REQUIRED:
        path = config/name
        if path.is_symlink() or not path.is_file(): raise ValueError('Missing regular configuration file: ' + name)
    values = parse_env(config/'compose.env')
    platform = parse_env(config/'platform.env')
    if pathlib.Path(values.get('PLATFORM_CONFIG_DIR','')).resolve() != config.resolve(): raise ValueError('Configuration path changed')
    if platform.get('BILLING_ENVIRONMENT') != 'SANDBOX' or platform.get('TRUST_ENVIRONMENT') != 'SANDBOX': raise ValueError('This installer is for the isolated sandbox preview only')
    if any(platform.get(name) != 'false' for name in DISABLED): raise ValueError('Provider activation requires separate acceptance; use provider-disabled preview configuration')
    if platform.get('PAYSTACK_SECRET_KEY') or platform.get('OTP_CHANNELS'): raise ValueError('Paid provider operations are disabled for this deployment rehearsal')
    host = values.get('PLATFORM_LAN_HOST','')
    if not any(ipaddress.IPv4Address(host) in ipaddress.ip_network(n) for n in ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16']): raise ValueError('A private LAN address is required')
    return values

def compose(root, config):
    return ['docker','compose','--project-name',PROJECT,'--env-file',str(config/'compose.env'),
            '--project-directory',str(root),'-f',str(root/'compose.platform.yaml')]

def verify_sources(root, release):
    manifest=root/'SOURCE-SHA256.json'
    if not manifest.is_file():raise ValueError('Use the verified release bundle')
    files=json.loads(manifest.read_text())
    digest=hashlib.sha256(json.dumps(files,sort_keys=True,separators=(',',':')).encode()).hexdigest()[:12]
    if digest!=release:raise ValueError('Source manifest does not match the configured release')
    for name,expected in files.items():
        path=root/name
        if path.is_symlink() or not path.resolve().is_relative_to(root.resolve()) or not path.is_file():raise ValueError('Unsafe source manifest path')
        if hashlib.sha256(path.read_bytes()).hexdigest()!=expected:raise ValueError('A release source file changed: '+name)

def inspect_network(values):
    network = values['CORE_SERVICES_NETWORK']
    core = json.loads(run(['docker','network','inspect',network],True))[0]
    if core.get('Labels',{}).get('com.docker.compose.project') != 'solace-lan' or not core.get('Internal'):
        raise ValueError('Expected the private network of the existing solace-lan project')
    wanted = ipaddress.ip_network(values['PLATFORM_PRIVATE_SUBNET'])
    names = run(['docker','network','ls','--format','{{.Name}}'],True).splitlines()
    for name in names:
        if name == PROJECT+'_private': continue
        data = json.loads(run(['docker','network','inspect',name],True))[0]
        for row in data.get('IPAM',{}).get('Config',[]) or []:
            subnet = row.get('Subnet')
            if subnet:
                other = ipaddress.ip_network(subnet)
                if wanted.version == other.version and wanted.overlaps(other): raise ValueError('Preview subnet overlaps an existing Docker network')

def check_resources(root):
    if shutil.disk_usage('/var/lib/docker' if pathlib.Path('/var/lib/docker').exists() else root).free < 5*1024**3:
        raise ValueError('At least 5 GiB of free Docker storage is required for the isolated preview build')
    memory = pathlib.Path('/proc/meminfo')
    if memory.exists():
        available = next(int(line.split()[1]) for line in memory.read_text().splitlines() if line.startswith('MemAvailable:'))
        if available < 1800*1024: raise ValueError('At least 1800 MiB available memory is required; stop unrelated build jobs first')

def receipt(root, config, command):
    images = {}
    for service in ['platform','portal','platform-edge']:
        identifier = run(command+['ps','-q',service],True)
        if identifier:
            data = json.loads(run(['docker','inspect','--format','{{json .}}',identifier],True))
            # Only persist the image identity; never persist Config.Env from Docker inspect.
            images[service] = {'imageId':data['Image'],'reference':data['Config']['Image']}
    folder = config.parent/'receipts'; folder.mkdir(mode=0o700,exist_ok=True)
    output = folder/('before-'+str(time.time_ns())+'.json')
    fd = os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w') as file: json.dump({'project':PROJECT,'root':str(root),'images':images},file,indent=2)
    return output,images

def main():
    parser = argparse.ArgumentParser();parser.add_argument('--config-dir',type=pathlib.Path,required=True);parser.add_argument('--preflight-only',action='store_true')
    args = parser.parse_args(); root = pathlib.Path(__file__).resolve().parents[2];config = args.config_dir.absolute()
    values = config_values(config);command = compose(root,config)
    verify_sources(root,values['PLATFORM_RELEASE'])
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as probe:probe.bind((values['PLATFORM_LAN_HOST'],0))
    # The file descriptor remains open for the duration of deployment.
    import fcntl
    lock=open(config/'.deploy.lock','a')
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:raise ValueError('Another preview deployment is already running')
    run(['docker','info','--format','{{.ServerVersion}}'],True)
    run(command+['config','--quiet'])
    check_resources(root);inspect_network(values)
    print('PASS configuration, private core network, subnet and build resources.',flush=True)
    if args.preflight_only: return
    deployment_status(config,values,'running')
    output,images = receipt(root,config,command)
    print('Saved private rollback image receipt: '+str(output),flush=True)
    if images:
        run(['node',str(root/'ops/platform/backup.mjs'),'--config-dir',str(config)])
    # Serial builds avoid competing Next.js/TypeScript memory peaks on the two-core server.
    for service in ['platform-migrate','platform','portal','platform-edge']:
        print('Building '+service+'…',flush=True);run(command+['build',service])
    run(command+['run','--rm','--no-deps','platform-edge','caddy','validate','--config','/etc/caddy/Caddyfile','--adapter','caddyfile'])
    run(command+['up','--detach','--wait','--wait-timeout','180'])
    for sql in ['seed','verify']:
        run(command+['run','--rm','--no-deps','--entrypoint','node','platform-migrate',
                     '--require','/app/dist/load-env.js','node_modules/prisma/build/index.js','db','execute','--schema','prisma','--file','prisma/'+sql+'.sql'])
    ca = config.parent/'preview-root-ca.crt'
    run(command+['cp','platform-edge:/data/caddy/pki/authorities/local/root.crt',str(ca)])
    os.chmod(ca,0o644)
    check_output=run(['python3',str(root/'ops/platform/check-preview.py'),'--config-dir',str(config),'--ca-file',str(ca)],True)
    print(check_output,flush=True)
    checks=json.loads(check_output.splitlines()[-1])
    if checks.get('passed')!=11: raise ValueError('The complete HTTPS acceptance batch did not pass')
    run(['node',str(root/'ops/platform/backup.mjs'),'--config-dir',str(config),'--rehearse'])
    identifiers=run(command+['ps','--status','running','-q'],True).splitlines()
    if identifiers:
        rows=run(['docker','stats','--no-stream','--format','{{json .}}',*identifiers],True)
        report=config.parent/'receipts'/('capacity-'+str(time.time_ns())+'.json')
        report.write_text(json.dumps({'scope':'isolated preview snapshot; not a production capacity guarantee','containers':[json.loads(line) for line in rows.splitlines()]},indent=2))
        report.chmod(0o600)
        print('Saved private resource snapshot: '+str(report),flush=True)
    deployment_status(config,values,'passed',https=checks,encryptedRestore=True)
    print('READY isolated preview: https://'+values['PLATFORM_LAN_HOST']+':8444',flush=True)
    print('Current member site on port 8443 was not replaced. Trust the new public CA on test devices before sign-in.',flush=True)

if __name__ == '__main__':
    try: main()
    except (ValueError,OSError,subprocess.SubprocessError) as error:
        print('Preview deployment stopped: '+str(error),file=sys.stderr)
        print('Existing member services and preview data were not deleted. Check the failed step above; this does not mean all startup checks passed.',file=sys.stderr)
        sys.exit(1)

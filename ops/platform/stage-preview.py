#!/usr/bin/env python3
"""Verify/extract the uploaded source and prepare a private, disabled-provider preview."""
import argparse,base64,hashlib,hmac,importlib.util,ipaddress,json,os,pathlib,re,socket,ssl,subprocess,tarfile,time,urllib.request,urllib.error

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--archive',type=pathlib.Path,required=True);parser.add_argument('--release',required=True);parser.add_argument('--lan',required=True)
    args=parser.parse_args();base=pathlib.Path.home()/'dexxadate-lan'
    if not re.fullmatch('[a-f0-9]{12}',args.release):raise ValueError('Invalid release identifier')
    if args.archive.is_symlink() or args.archive.resolve().parent!=(base/'incoming').resolve():raise ValueError('Use the uploaded incoming archive')
    address=ipaddress.IPv4Address(args.lan)
    if not any(address in ipaddress.ip_network(n) for n in ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16']):raise ValueError('Use the local LAN address')
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as probe:probe.bind((str(address),0))
    target=base/'platform-preview/releases'/args.release
    if target.is_symlink():raise ValueError('Release path cannot be a symlink')
    target.mkdir(parents=True,exist_ok=True,mode=0o755)
    with tarfile.open(args.archive,'r:gz') as archive:
        entries=archive.getmembers()
        if len(entries)>300 or sum(entry.size for entry in entries)>32*1024*1024:raise ValueError('Source bundle exceeds limits')
        names=set()
        for entry in entries:
            name=pathlib.PurePosixPath(entry.name)
            destination=target.joinpath(*name.parts)
            if not entry.isfile() or name.is_absolute() or '..' in name.parts or entry.name in names or not destination.resolve().is_relative_to(target.resolve()):raise ValueError('Unsafe source bundle entry')
            names.add(entry.name)
            if destination.is_symlink():raise ValueError('Release source cannot be a symlink')
            content=archive.extractfile(entry).read()
            if destination.exists() and destination.read_bytes()!=content:raise ValueError('Existing release source changed')
            destination.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
            if not destination.exists():
                fd=os.open(destination,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o644)
                with os.fdopen(fd,'wb') as output:output.write(content)
    manifest=json.loads((target/'SOURCE-SHA256.json').read_text())
    digest=hashlib.sha256(json.dumps(manifest,sort_keys=True,separators=(',',':')).encode()).hexdigest()[:12]
    if digest!=args.release or set(manifest)|{'SOURCE-SHA256.json'}!=names:raise ValueError('Source manifest and archive differ')
    for name,expected in manifest.items():
        if hashlib.sha256((target/name).read_bytes()).hexdigest()!=expected:raise ValueError('Source checksum failed')
    module_path=target/'ops/platform/prepare.py';spec=importlib.util.spec_from_file_location('prepare',module_path);prepare=importlib.util.module_from_spec(spec);spec.loader.exec_module(prepare)
    selected=None
    for name in ['lan.env','sandbox.env']:
        path=base/name
        if not path.is_file() or path.is_symlink():continue
        key=prepare.parse_env(path).get('TOKEN_SECRET','')
        if len(key)<48:continue
        # This scoped, non-member proof cannot read account data. HTTP 403 proves the gateway recognized the signing key.
        body=base64.urlsafe_b64encode(json.dumps({'sub':'configuration-check','scope':'deployment-check','exp':int(time.time())+30},separators=(',',':')).encode()).decode().rstrip('=')
        signature=base64.urlsafe_b64encode(hmac.new(key.encode(),body.encode(),hashlib.sha256).digest()).decode().rstrip('=')
        request=urllib.request.Request('https://'+args.lan+':8443/api/global/regions',headers={'Authorization':'Bearer '+body+'.'+signature})
        try:urllib.request.urlopen(request,context=ssl._create_unverified_context(),timeout=8).close()
        except urllib.error.HTTPError as response:
            if response.code==403:selected=path;break
    if selected is None:raise ValueError('Could not identify the current core signing configuration; no credentials were changed')
    config=base/'platform-preview/config'
    result=prepare.prepare(config,selected,args.lan,args.release)
    command=['docker','compose','--project-name','dexxadate-platform-preview','--env-file',str(config/'compose.env'),'--project-directory',str(target),'-f',str(target/'compose.platform.yaml'),'config','--quiet']
    subprocess.run(command,check=True,timeout=30)
    runtime=base/'runtime/node-v24.22.3-linux-x64/bin'
    if not (runtime/'node').is_file():raise ValueError('The existing Node runtime was not found')
    launcher=base/'incoming/start-platform-preview.sh'
    if launcher.is_symlink():raise ValueError('Launcher cannot be a symlink')
    text='#!/usr/bin/env bash\nset -euo pipefail\nexec sudo env PATH="'+str(runtime)+':/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" python3 "'+str(target/'ops/platform/deploy.py')+'" --config-dir "'+str(config)+'"\n'
    launcher.write_text(text,encoding='utf-8');launcher.chmod(0o700)
    result.update({'sourceVerified':True,'composeValidated':True,'coreConfiguration':selected.name,'containersStarted':False})
    print(json.dumps(result))

if __name__=='__main__':
    try:main()
    except (ValueError,OSError,subprocess.SubprocessError) as error:raise SystemExit(str(error))

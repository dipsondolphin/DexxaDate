#!/usr/bin/env python3
"""Rollback only the isolated preview application images; never rewind or delete its database."""
import argparse,json,pathlib,re,subprocess,uuid
from deploy import PROJECT,config_values,compose,run

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--config-dir',type=pathlib.Path,required=True);parser.add_argument('--receipt',type=pathlib.Path,required=True)
    args=parser.parse_args();root=pathlib.Path(__file__).resolve().parents[2];config=args.config_dir.absolute()
    config_values(config)
    if args.receipt.is_symlink() or args.receipt.resolve().parent!=(config.parent/'receipts').resolve():raise ValueError('Use a private receipt from this preview')
    saved=json.loads(args.receipt.read_text());images=saved.get('images',{})
    if saved.get('project')!=PROJECT or set(images)!={'platform','portal','platform-edge'}:raise ValueError('This receipt does not contain a complete previous preview release')
    tag=uuid.uuid4().hex[:12];services={}
    for service,row in images.items():
        identifier=row.get('imageId','')
        if not re.fullmatch(r'sha256:[a-f0-9]{64}',identifier):raise ValueError('Invalid saved image identity')
        actual=run(['docker','image','inspect','--format','{{.Id}}',identifier],True)
        if actual!=identifier:raise ValueError('The saved image is no longer available locally')
        alias='dexxadate-rollback-'+service+':'+tag
        run(['docker','tag',identifier,alias]);services[service]={'image':alias,'pull_policy':'never'}
    override=config.parent/'receipts'/('rollback-'+tag+'.json');override.write_text(json.dumps({'services':services}),encoding='utf-8');override.chmod(0o600)
    command=compose(root,config)+['-f',str(override)]
    run(command+['up','--no-build','--no-deps','--detach','--wait','--wait-timeout','180','platform','portal','platform-edge'])
    print('PASS previous preview application images restored. Database and member site were not rewound or deleted.')
    print('Run check-preview.py again; schema compatibility must be validated before any public rollout.')

if __name__=='__main__':
    try:main()
    except (ValueError,OSError,subprocess.SubprocessError) as error:raise SystemExit(str(error))

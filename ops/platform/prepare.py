#!/usr/bin/env python3
"""Prepare an additive, provider-disabled LAN preview. Never prints credentials."""
import argparse, ipaddress, json, os, pathlib, re, secrets, stat

def parse_env(path):
    result = {}
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        line = line.strip()
        if not line or line.startswith('#'): continue
        match = re.fullmatch(r'([A-Z][A-Z0-9_]*)=(.*)', line)
        if not match: raise ValueError('Unsupported environment-file syntax')
        key, value = match.groups()
        if key in result: raise ValueError('Duplicate configuration key: ' + key)
        if value.startswith(('"', "'")):
            if len(value) < 2 or value[-1] != value[0]: raise ValueError('Invalid quoted configuration')
            value = value[1:-1]
        if any(c in value for c in ['\r', '\n', '\x00']): raise ValueError('Invalid configuration value')
        result[key] = value
    return result

def private_dir(path):
    if path.is_symlink(): raise ValueError('Configuration directory cannot be a symlink')
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name != 'nt':
        if path.stat().st_uid != os.getuid(): raise ValueError('Run preparation as the configuration owner')
        os.chmod(path, 0o700)

def write_new(path, text, mode=0o444):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as file: file.write(text)
    os.chmod(path, mode)

def env_text(values):
    return ''.join(key + '=' + json.dumps(str(value), ensure_ascii=True) + '\n' for key, value in values.items())

def prepare(config, core_env, host, release, network='solace-lan_services'):
    address = ipaddress.IPv4Address(host)
    if not any(address in ipaddress.ip_network(n) for n in ['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16']): raise ValueError('Use the server LAN IPv4 address')
    if not re.fullmatch(r'[a-f0-9]{12,64}', release): raise ValueError('Invalid release identifier')
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', network): raise ValueError('Invalid existing core network')
    if not core_env.is_file() or core_env.is_symlink(): raise ValueError('Use the existing private core environment file')
    core = parse_env(core_env)
    signing = core.get('TOKEN_SECRET', '')
    if len(signing) < 48: raise ValueError('The existing account signing key is required')
    public = 'https://' + host + ':8444'
    present = prepare_platform(config, signing, public)
    compose = {'PLATFORM_RELEASE':release,'PLATFORM_CONFIG_DIR':str(config.resolve()),'PLATFORM_LAN_HOST':host,
               'CORE_SERVICES_NETWORK':network,'PLATFORM_PRIVATE_SUBNET':'172.31.249.0/24','PLATFORM_PORTAL_PRIVATE_IP':'172.31.249.10'}
    target = config/'compose.env'
    if target.is_symlink(): raise ValueError('Compose configuration cannot be a symlink')
    if target.exists(): target.write_text(env_text(compose), encoding='utf-8')
    else: write_new(target, env_text(compose), 0o600)
    os.chmod(target, 0o600)
    return {'configured':True,'reusedSecrets':bool(present),'url':public,'release':release}

def prepare_platform(config, signing, public):
    # Compose bind mounts retain file permissions. The host directory is mode 0700.
    private_dir(config)
    names = ['postgres-password','redis.conf','platform.env','portal.env']
    present = [name for name in names if (config/name).exists()]
    for name in names:
        if (config/name).is_symlink(): raise ValueError('Platform configuration cannot contain symlinks')
    if present and len(present) != len(names): raise ValueError('Partial configuration detected; review it before proceeding')
    if not present:
        postgres, redis = secrets.token_hex(32), secrets.token_hex(32)
        handoff = secrets.token_hex(48)
        platform = {
            'DATABASE_URL':'postgresql://solace_platform:'+postgres+'@platform-db:5432/solace_platform?connection_limit=5&pool_timeout=5',
            'TOKEN_SECRET':signing,'PRICING_SESSION_URL':'http://auth:4101/internal/session',
            'BILLING_CUSTOMER_URL':'http://auth:4101/internal/billing/customer',
            'TRUST_PROFILE_ORIGIN':'http://profiles:4103','INTERNAL_HTTP_SERVICE_HOSTS':'auth,profiles',
            'PRICING_HOST':'0.0.0.0','PRICING_PORT':'4202','PRICING_CORS_ORIGINS':public,
            'BILLING_PHASE3_ENABLED':'true','BILLING_ENVIRONMENT':'SANDBOX',
            'BILLING_REDIS_URL':'redis://:'+redis+'@platform-redis:6379/0',
            'TRUST_REDIS_URL':'redis://:'+redis+'@platform-redis:6379/1',
            'BILLING_ENCRYPTION_KEY':secrets.token_hex(32),'PLATFORM_BACKUP_KEY':secrets.token_hex(32),'BILLING_DUNNING_RETRY_HOURS':'24,72,120',
            'BILLING_DUNNING_GRACE_HOURS':'168','BILLING_REMINDERS_ENABLED':'false',
            'CONTACT_VERIFICATION_ENABLED':'true','PHOTO_VERIFICATION_ENABLED':'false','ID_VERIFICATION_ENABLED':'false',
            'TRUST_WORKER_ENABLED':'true','TRUST_ENVIRONMENT':'SANDBOX','TRUST_PROXY_ADDRESSES':'172.31.249.10',
            'OTP_HASH_KEY':secrets.token_hex(48),'OTP_CHANNELS':'','OTP_WHATSAPP_PROVIDER':'TERMII',
            'TRUST_DOCUMENT_HASH_KEY':secrets.token_hex(48),'TRUST_DEVICE_HASH_KEY':secrets.token_hex(48),
            'TRUST_HANDOFF_KEY':secrets.token_hex(32),'TRUST_HANDOFF_INTERNAL_SECRET':handoff,
            'TRUST_DEDUP_ENABLED':'false','PLATFORM_ACCESS_LOGS':'true',
            'DOJAH_ENABLED':'false','SMILE_ENABLED':'false','SUMSUB_ENABLED':'false',
            'STRIPE_ENABLED':'false','PADDLE_ENABLED':'false','FLUTTERWAVE_ENABLED':'false','REVENUECAT_ENABLED':'false',
        }
        portal = {'APP_PUBLIC_ORIGIN':public,'MEMBER_API_ORIGIN':'http://gateway:4100',
                  'PLATFORM_API_ORIGIN':'http://platform-api:4202','INTERNAL_HTTP_SERVICE_HOSTS':'gateway,platform-api',
                  'APP_CLIENT_IP_HEADER':'x-real-ip','TRUST_HANDOFF_INTERNAL_SECRET':handoff}
        write_new(config/'postgres-password', postgres+'\n')
        write_new(config/'redis.conf', 'bind 0.0.0.0\nprotected-mode yes\nrequirepass '+redis+'\nappendonly yes\nappendfsync everysec\nmaxmemory 128mb\nmaxmemory-policy noeviction\nsave ""\n')
        write_new(config/'platform.env', env_text(platform))
        write_new(config/'portal.env', env_text(portal))
    else:
        platform, portal = parse_env(config/'platform.env'), parse_env(config/'portal.env')
        if platform.get('TOKEN_SECRET') != signing: raise ValueError('The preview and account service keys differ; review the configuration')
        if portal.get('APP_PUBLIC_ORIGIN') != public: raise ValueError('LAN address changed; update the saved preview configuration deliberately')
    for name in names:
        path = config/name
        if path.is_symlink() or not path.is_file(): raise ValueError('Configuration must contain regular files')
    return present

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--config-dir', type=pathlib.Path, required=True)
    parser.add_argument('--core-env', type=pathlib.Path, required=True)
    parser.add_argument('--lan', required=True)
    parser.add_argument('--release', required=True)
    parser.add_argument('--core-network', default='solace-lan_services')
    args = parser.parse_args()
    try: print(json.dumps(prepare(args.config_dir,args.core_env,args.lan,args.release,args.core_network)))
    except (ValueError,OSError) as error: raise SystemExit(str(error))

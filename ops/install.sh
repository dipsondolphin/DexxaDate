#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  printf '%s\n' 'Usage: bash ops/install.sh' \
    '       bash ops/install.sh --init-core-env PATH' \
    '       bash ops/install.sh --lan PRIVATE_IPV4 PATH' \
    '       bash ops/install.sh --core sandbox|production PATH'
}

if [[ ${1:-} == --help && $# == 1 ]]; then
  usage
  exit 0
fi

if [[ ${1:-} == --init-core-env && $# == 2 ]]; then
  output=$2
  if [[ $output != *.env ]]; then
    echo 'Choose a filename ending in .env for the private configuration.' >&2
    exit 2
  fi
  umask 077
  command -v openssl >/dev/null || { echo 'Install OpenSSL first.' >&2; exit 1; }
  # Exclusive creation protects existing signing and encryption keys.
  if [[ -e "$output" || -L "$output" ]]; then
    echo 'Choose a new environment file. Existing keys must be preserved.' >&2
    exit 1
  fi
  signing_key=$(openssl rand -hex 48)
  key_lines=()
  for key in MFA_ENCRYPTION_KEY AUTH_EMAIL_KEY IDENTITY_FINGERPRINT_KEY PRIVACY_EXPORT_KEY \
             MEDIA_ENCRYPTION_KEY NOTIFICATION_ENCRYPTION_KEY CHAT_PHOTO_ENCRYPTION_KEY \
             VOICE_ENCRYPTION_KEY BILLING_ENCRYPTION_KEY; do
    value=$(openssl rand -hex 32)
    key_lines+=("$key=$value")
  done
  (
    set -o noclobber
    {
      cat ops/core.env.example
      printf '\nTOKEN_SECRET=%s\n' "$signing_key"
      printf '%s\n' "${key_lines[@]}"
    } > "$output"
  )
  printf 'Created the private configuration file. Add the hostname and provider settings before deployment.\n'
  exit 0
fi

if [[ ${1:-} == --lan && $# == 3 ]]; then
  host=$2
  env_file=$3
  for command in node docker ip; do
    command -v "$command" >/dev/null || { printf 'Install %s before deploying.\n' "$command" >&2; exit 1; }
  done
  node --input-type=module -e 'import {isPrivateIPv4} from "./scripts/check-core-release.mjs"; if (!isPrivateIPv4(process.argv[1])) process.exitCode=1;' -- "$host" ||
    { echo 'Choose a private IPv4 address for the LAN preview.' >&2; exit 2; }
  if ! ip -4 -o addr show | awk '{split($4,address,"/"); print address[1]}' | grep -Fx "$host" >/dev/null; then
    echo 'The requested address must belong to this server.' >&2
    exit 2
  fi
  docker compose version >/dev/null
  if [[ ! -e "$env_file" ]]; then bash ops/install.sh --init-core-env "$env_file"; fi
  [[ -f "$env_file" ]] || { echo 'Provide a LAN environment file.' >&2; exit 2; }
  chmod 600 "$env_file"
  export SOLACE_HOST="$host"
  compose=(docker compose --project-name solace-lan --env-file "$env_file" -f compose.yaml -f compose.core.yaml -f compose.lan.yaml)
  "${compose[@]}" config --quiet
  "${compose[@]}" up --build --detach --wait --wait-timeout 120
  mkdir -p .local
  ca_path=.local/lan-root-ca.crt
  downloaded_ca=$(mktemp .local/lan-ca.XXXXXX)
  trap 'rm -f -- "$downloaded_ca"' EXIT
  for ((attempt=0; attempt<15; attempt++)); do
    if "${compose[@]}" cp 'https-edge:/data/caddy/pki/authorities/local/root.crt' "$downloaded_ca" 2>/dev/null &&
       [[ -s "$downloaded_ca" ]]; then
      chmod 644 "$downloaded_ca"
      mv -- "$downloaded_ca" "$ca_path"
      break
    fi
    sleep 2
  done
  [[ ! -e "$downloaded_ca" ]] || { echo 'The LAN certificate authority was not exported.' >&2; exit 1; }
  NODE_EXTRA_CA_CERTS="$PWD/$ca_path" node scripts/check-core-release.mjs "https://$host:8443" --stage lan --wait-seconds 60
  printf 'LAN preview: https://%s:8443/\nPublic CA certificate for trusted test devices: %s\n' "$host" "$ca_path"
  exit 0
fi

if [[ ${1:-} == --core && $# == 3 && ( $2 == sandbox || $2 == production ) ]]; then
  stage=$2
  env_file=$3
  [[ -f "$env_file" ]] || { echo 'Create and configure the core release environment file first.' >&2; exit 1; }
  for command in node docker; do
    command -v "$command" >/dev/null || { printf 'Install %s before deploying.\n' "$command" >&2; exit 1; }
  done
  docker compose version >/dev/null
  chmod 600 "$env_file"
  export COMPOSE_FILE=compose.yaml:compose.core.yaml
  export COMPOSE_PATH_SEPARATOR=:
  export COMPOSE_PROFILES=mail
  export COMPOSE_PROJECT_NAME="solace-$stage"
  node scripts/provider-preflight.mjs --compose --env-file "$env_file" --core "$stage" --https-edge
  compose=(docker compose --env-file "$env_file")
  "${compose[@]}" run --no-deps --rm -T https-edge caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  "${compose[@]}" up --build --detach --wait --wait-timeout 120
  host=$("${compose[@]}" exec -T https-edge printenv SOLACE_HOST)
  node scripts/check-core-release.mjs "https://$host" --stage "$stage" --wait-seconds 90
  exit 0
fi

if [[ $# != 0 ]]; then
  usage >&2
  exit 2
fi

command -v docker >/dev/null || { echo 'Install Docker Engine and its Compose plugin first.' >&2; exit 1; }
docker compose version >/dev/null
if [ ! -f .env ]; then
  umask 077
  printf 'TOKEN_SECRET=%s\n' "$(openssl rand -hex 48)" > .env
fi
chmod 600 .env
if ! grep -q '^MFA_ENCRYPTION_KEY=' .env; then
  umask 077
  printf '\nMFA_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^AUTH_EMAIL_KEY=' .env; then
  umask 077
  printf '\nAUTH_EMAIL_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^IDENTITY_FINGERPRINT_KEY=' .env; then
  printf '\nIDENTITY_FINGERPRINT_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^PRIVACY_EXPORT_KEY=' .env; then
  printf '\nPRIVACY_EXPORT_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^MEDIA_ENCRYPTION_KEY=' .env; then
  printf '\nMEDIA_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^NOTIFICATION_ENCRYPTION_KEY=' .env; then
  printf '\nNOTIFICATION_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^NOTIFICATION_EMAIL_MODE=' .env; then
  printf '\nNOTIFICATION_EMAIL_MODE=local\nNOTIFICATION_PUBLIC_URL=http://127.0.0.1:8080\nNOTIFICATION_LIVE_ENABLED=false\n' >> .env
fi
if ! grep -q '^CHAT_PHOTO_ENCRYPTION_KEY=' .env; then
  printf '\nCHAT_PHOTO_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^VOICE_ENCRYPTION_KEY=' .env; then
  printf '\nVOICE_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^BILLING_ENCRYPTION_KEY=' .env; then
  printf '\nBILLING_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
fi
if ! grep -q '^BILLING_MODE=' .env; then
  printf '\nBILLING_MODE=off\nBILLING_LIVE_ENABLED=false\n' >> .env
fi
docker compose config --quiet
docker compose up --build -d
printf '\nSolace pilot: http://127.0.0.1:8080\nUse a TLS reverse proxy before making it externally accessible.\n'

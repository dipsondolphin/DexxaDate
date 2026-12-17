#!/bin/sh
set -eu
: "${PLATFORM_LAN_HOST:?Set the preview LAN hostname}"
# Connect inside the container, preserving the configured TLS/HTTP hostname.
# Trust only the local preview CA; do not disable certificate verification.
exec curl --fail --silent --show-error --noproxy '*' --proto '=https' \
  --connect-timeout 2 --max-time 3 \
  --cacert /data/caddy/pki/authorities/local/root.crt \
  --resolve "${PLATFORM_LAN_HOST}:8444:127.0.0.1" \
  --output /dev/null "https://${PLATFORM_LAN_HOST}:8444/health"

#!/usr/bin/env bash
# Run in the target Ubuntu console as an operator with sudo access.
set -euo pipefail

if [[ $# != 2 || ! $1 =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ || ! $2 =~ ^[a-f0-9]{40}$ ]]; then
  printf '%s\n' 'Usage: bash bootstrap-public-ubuntu.sh "ssh-ed25519 PUBLIC_KEY" RELEASE_COMMIT' >&2
  exit 2
fi
ssh_key="restrict $1 dexxadate-deployment"
revision=$2
operator=dipsondolphin

sudo apt-get update
sudo apt-get install -y ca-certificates curl git nano openssl openssh-server python3
sudo systemctl enable --now ssh
if ! command -v docker >/dev/null; then
  sudo apt-get install -y docker.io docker-compose-v2 docker-buildx
fi
sudo systemctl enable --now docker
sudo docker compose version
sudo docker buildx version

if ! id "$operator" >/dev/null 2>&1; then
  sudo adduser --disabled-password --gecos '' "$operator"
fi
operator_home=$(getent passwd "$operator" | cut -d: -f6)
sudo install -d -m 700 -o "$operator" -g "$(id -gn "$operator")" "$operator_home/.ssh"
keys="$operator_home/.ssh/authorized_keys"
sudo -u "$operator" test ! -L "$keys"
sudo -u "$operator" touch "$keys"
sudo -u "$operator" chmod 600 "$keys"
if ! sudo -u "$operator" grep -Fqx -- "$ssh_key" "$keys"; then
  printf '\n%s\n' "$ssh_key" | sudo -u "$operator" tee -a "$keys" >/dev/null
fi
sudo usermod -aG docker "$operator"

sudo -H -u "$operator" bash -s -- "$revision" <<'OPERATOR'
set -euo pipefail
umask 077
revision=$1
root="$HOME/dexxadate"
release="$root/releases/$revision"
config="$HOME/.config/dexxadate"
install -d -m 700 "$root" "$root/releases" "$config"
if [[ ! -d "$release/.git" ]]; then
  # The source checkout is separate from private configuration and is read by Docker builds.
  (
    umask 022
    git init --quiet "$release"
    git -C "$release" fetch --quiet --depth 1 https://github.com/dipsondolphin/DexxaDate.git "$revision"
    git -C "$release" checkout --quiet --detach FETCH_HEAD
  )
fi
[[ $(git -C "$release" rev-parse HEAD) == "$revision" ]]
git -C "$release" diff --quiet HEAD

for stage in sandbox production; do
  stage_dir="$config/$stage"
  install -d -m 700 "$stage_dir"
  providers="$stage_dir/providers.env"
  core="$stage_dir/core.env"
  if [[ ! -e "$providers" && ! -L "$providers" ]]; then
    (
      set -o noclobber
      {
        grep -v '^FLUTTERWAVE_WEBHOOK_HASH=' "$release/ops/live-providers.env.example"
        printf 'FLUTTERWAVE_WEBHOOK_HASH=%s\n' "$(openssl rand -hex 32)"
      } > "$providers"
    )
  fi
  if [[ ! -e "$core" && ! -L "$core" ]]; then
    bash "$release/ops/install.sh" --init-core-env "$core"
  fi
  [[ -f "$providers" && ! -L "$providers" && -f "$core" && ! -L "$core" ]]
  chmod 600 "$providers" "$core"
  printf 'Edit privately: %s\n' "$providers"
done
printf 'Verified source revision: %s\n' "$revision"
OPERATOR

sudo ssh-keygen -l -E sha256 -f /etc/ssh/ssh_host_ed25519_key.pub

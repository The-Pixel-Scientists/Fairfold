#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The hosted demo's start-up script (README.md). Compute Engine runs it as
# root on every boot of a Debian 12 machine. It installs Docker, Node.js and
# pnpm once, checks out the branch the instance names, starts the stack with
# the public host names (compose.demo.yaml), seeds it once, and puts Caddy in
# front for the public certificates. Each boot runs it again, so a reset
# brings the stack back and picks up the branch's latest commit.
#
# Instance metadata it reads, each optional:
#   fairfold-ref        the branch to run (main)
#   fairfold-scenario   the seed scenario, used on the first boot (wave1)
#   fairfold-domain     the domain the apps are served under; without it,
#                       <external address>.sslip.io
#
# The apps are https://console.<domain> and https://portal.<domain>, and
# Mailpit is https://mail.<domain> behind a password. The seed's password is
# in /root/.tps/stack/<project>/TPS_STACK_SEED_PASSWORD and Mailpit's in
# /opt/fairfold/mail-password. Progress is in /var/log/fairfold-demo.log.

set -euo pipefail
exec > >(tee -a /var/log/fairfold-demo.log) 2>&1
echo "== $(date --utc +%FT%TZ) start-up"

NODE_VERSION=26.12.1
COREPACK_VERSION=0.36.0
CADDY_IMAGE=caddy:2.10
ROOT=/opt/fairfold
REPO=$ROOT/Fairfold

meta() {
  curl --silent --fail --header 'Metadata-Flavor: Google' \
    "http://metadata.google.internal/computeMetadata/v1/$1" || true
}
REF=$(meta instance/attributes/fairfold-ref)
REF=${REF:-main}
SCENARIO=$(meta instance/attributes/fairfold-scenario)
SCENARIO=${SCENARIO:-wave1}
ADDRESS=$(meta instance/network-interfaces/0/access-configs/0/external-ip)
DOMAIN=$(meta instance/attributes/fairfold-domain)
DOMAIN=${DOMAIN:-${ADDRESS//./-}.sslip.io}

mkdir -p "$ROOT"
chmod 0700 "$ROOT"

if ! command -v docker >/dev/null; then
  echo "== installing Docker"
  apt-get update
  apt-get install --yes ca-certificates curl git xz-utils openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $VERSION_CODENAME stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install --yes docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

if [ "$(node --version 2>/dev/null || true)" != "v$NODE_VERSION" ]; then
  echo "== installing Node.js $NODE_VERSION"
  work=$(mktemp -d)
  (
    cd "$work"
    curl -fsSLO "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz"
    curl -fsSLO "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
    grep " node-v$NODE_VERSION-linux-x64.tar.xz\$" SHASUMS256.txt | sha256sum --check -
    tar -xJf "node-v$NODE_VERSION-linux-x64.tar.xz" -C /usr/local --strip-components=1
  )
  rm -rf "$work"
  npm install --global --ignore-scripts "corepack@$COREPACK_VERSION"
  corepack enable
fi

export HOME=/root CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if [ ! -d "$REPO/.git" ]; then
  echo "== cloning $REF"
  git clone --branch "$REF" https://github.com/The-Pixel-Scientists/Fairfold.git "$REPO"
elif git -C "$REPO" fetch origin "$REF"; then
  echo "== updating to the latest $REF"
  git -C "$REPO" checkout --force -B "$REF" FETCH_HEAD
else
  echo "== $REF could not be fetched; keeping $(git -C "$REPO" rev-parse --short HEAD)"
fi
cd "$REPO"
pnpm install --frozen-lockfile

export TPS_STACK_CONSOLE_HOST="console.$DOMAIN"
export TPS_STACK_PORTAL_HOST="portal.$DOMAIN"
export TPS_STACK_COMPOSE_OVERRIDE="$REPO/infra/demo/gcp/compose.demo.yaml"

echo "== starting the stack for $DOMAIN"
pnpm stack
if [ ! -f "$ROOT/seeded" ]; then
  echo "== seeding the $SCENARIO scenario"
  pnpm stack seed "$SCENARIO"
  touch "$ROOT/seeded"
fi

port() {
  node scripts/dev-names.ts | node --eval \
    "let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => console.log(JSON.parse(s).ports['$1']))"
}
CONSOLE_PORT=$(port stackConsole)
PORTAL_PORT=$(port stackPortal)
MAIL_PORT=$(port stackMail)

if [ ! -f "$ROOT/mail-password" ]; then
  (umask 077 && openssl rand -base64 18 >"$ROOT/mail-password")
fi
docker pull --quiet "$CADDY_IMAGE"
MAIL_HASH=$(docker run --rm "$CADDY_IMAGE" caddy hash-password --plaintext "$(cat "$ROOT/mail-password")")

app_site() {
  cat <<SITE
$1 {
	reverse_proxy https://127.0.0.1:$2 {
		header_up Host {host}
		transport http {
			tls_insecure_skip_verify
			tls_server_name $1
		}
	}
}

SITE
}
{
  app_site "console.$DOMAIN" "$CONSOLE_PORT"
  app_site "portal.$DOMAIN" "$PORTAL_PORT"
  cat <<SITE
mail.$DOMAIN {
	basic_auth {
		demo $MAIL_HASH
	}
	reverse_proxy 127.0.0.1:$MAIL_PORT
}
SITE
} >"$ROOT/Caddyfile"

echo "== starting Caddy"
docker rm --force fairfold-caddy >/dev/null 2>&1 || true
docker run --detach --name fairfold-caddy --restart unless-stopped --network host \
  --volume fairfold-caddy-data:/data --volume fairfold-caddy-config:/config \
  --volume "$ROOT/Caddyfile:/etc/caddy/Caddyfile:ro" "$CADDY_IMAGE"

echo "== ready: https://console.$DOMAIN and https://portal.$DOMAIN"

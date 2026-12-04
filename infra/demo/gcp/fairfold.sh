#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# `fairfold` on the demo server (docs/demo/gcp.md). Run it with sudo. Each
# command runs `pnpm stack` as the fairfold user, in /home/fairfold/Fairfold,
# with the public hosts from the instance's metadata. `fairfold help` lists
# the commands. certbot calls proxy-stop, install-certificate and
# proxy-start when it renews the certificate.

set -euo pipefail

readonly CHECKOUT=/home/fairfold/Fairfold
readonly CERTIFICATE_NAME=fairfold
readonly LIVE=/etc/letsencrypt/live/$CERTIFICATE_NAME

usage() {
  cat <<'USAGE'
sudo fairfold start               get the certificate if there is none, then build
                                  and start the stack (every boot runs this)
sudo fairfold seed [scenario]     fill the empty stack with synthetic data (configured)
sudo fairfold password            print the seeded accounts' shared password
sudo fairfold status              list the containers and their health
sudo fairfold logs [service]      the last 200 lines of the stack's logs
sudo fairfold update <ref>        check out a branch, tag or commit and restart
sudo fairfold reset               delete every row, file and secret, then start
                                  empty (the certificate is kept)

For certbot's renewals:
sudo fairfold proxy-stop          free port 80 for certbot
sudo fairfold install-certificate copy the new certificate to the stack and
                                  restart the proxy with it
sudo fairfold proxy-start         start the proxy again if it is stopped
USAGE
}

meta() {
  curl --fail --silent --header 'Metadata-Flavor: Google' \
    "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1" || true
}

command=${1:-help}
shift || true
if [ "$command" = help ]; then
  usage
  exit 0
fi

if [ "$(id -u)" -ne 0 ]; then
  echo 'Run it with sudo.' >&2
  exit 1
fi

CONSOLE_HOST=$(meta fairfold-console-host)
PORTAL_HOST=$(meta fairfold-portal-host)
readonly CONSOLE_HOST PORTAL_HOST

# A command as the fairfold user, in the checkout, with Node.js on the path.
as_fairfold() {
  runuser -u fairfold -- env --chdir="$CHECKOUT" \
    PATH="/opt/node/bin:/usr/local/bin:/usr/bin:/bin" HOME=/home/fairfold \
    TPS_STACK_CONSOLE_HOST="$CONSOLE_HOST" TPS_STACK_PORTAL_HOST="$PORTAL_HOST" \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 "$@"
}

require_hosts() {
  if [ -z "$CONSOLE_HOST" ] || [ -z "$PORTAL_HOST" ]; then
    echo 'Set the fairfold-console-host and fairfold-portal-host metadata first.' >&2
    exit 1
  fi
}

# The stack's secrets folder, as stack.ts names it.
secrets_folder() {
  local project
  project=$(as_fairfold node --print \
    "JSON.parse(require('node:child_process').execFileSync(process.execPath, ['scripts/dev-names.ts'], { encoding: 'utf8' })).stackProject")
  echo "/home/fairfold/.tps/stack/$project"
}

proxy_container() {
  docker ps --all --quiet --filter label=com.docker.compose.service=proxy
}

install_certificate() {
  local folder
  folder=$(secrets_folder)
  install -d -o fairfold -g fairfold -m 0700 /home/fairfold/.tps /home/fairfold/.tps/stack "$folder"
  install -o fairfold -g fairfold -m 0600 "$LIVE/fullchain.pem" "$folder/TPS_STACK_PROXY_CERTIFICATE"
  install -o fairfold -g fairfold -m 0600 "$LIVE/privkey.pem" "$folder/TPS_STACK_PROXY_KEY"
}

ensure_certificate() {
  if [ -f "$LIVE/fullchain.pem" ]; then
    install_certificate
    return
  fi
  local email
  email=$(meta fairfold-acme-email)
  if [ -z "$email" ]; then
    echo 'Set the fairfold-acme-email metadata first.' >&2
    exit 1
  fi
  # Port 80 must reach this server from the internet, and both hosts must
  # already point at its address. certbot keeps the hooks for every renewal.
  certbot certonly --standalone --non-interactive --agree-tos --email "$email" \
    --cert-name "$CERTIFICATE_NAME" --domains "$CONSOLE_HOST,$PORTAL_HOST" \
    --pre-hook '/usr/local/bin/fairfold proxy-stop' \
    --deploy-hook '/usr/local/bin/fairfold install-certificate' \
    --post-hook '/usr/local/bin/fairfold proxy-start'
  install_certificate
}

start() {
  require_hosts
  ensure_certificate
  as_fairfold pnpm install --frozen-lockfile
  as_fairfold pnpm stack
}

case $command in
  start)
    start
    ;;
  seed)
    require_hosts
    as_fairfold pnpm stack seed "${1:-configured}"
    ;;
  password)
    cat "$(secrets_folder)/TPS_STACK_SEED_PASSWORD"
    echo
    ;;
  status)
    require_hosts
    as_fairfold pnpm stack ps
    ;;
  logs)
    require_hosts
    as_fairfold pnpm stack logs --tail 200 "$@"
    ;;
  update)
    if [ -z "${1:-}" ]; then
      echo 'Name the branch, tag or commit: sudo fairfold update main' >&2
      exit 1
    fi
    as_fairfold git fetch --tags origin
    if as_fairfold git rev-parse --verify --quiet "origin/$1^{commit}" >/dev/null; then
      as_fairfold git checkout --detach "origin/$1"
    else
      as_fairfold git checkout --detach "$1"
    fi
    install -m 0755 "$CHECKOUT/infra/demo/gcp/fairfold.sh" /usr/local/bin/fairfold
    exec /usr/local/bin/fairfold start
    ;;
  reset)
    require_hosts
    as_fairfold pnpm stack down --volumes
    start
    ;;
  proxy-stop)
    container=$(proxy_container)
    if [ -n "$container" ]; then docker stop "$container" >/dev/null; fi
    ;;
  install-certificate)
    install_certificate
    container=$(proxy_container)
    # The proxy reads its certificate when it is made, so make it again.
    if [ -n "$container" ]; then
      docker rm --force "$container" >/dev/null
      start
    fi
    ;;
  proxy-start)
    container=$(proxy_container)
    if [ -n "$container" ]; then docker start "$container" >/dev/null; fi
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac

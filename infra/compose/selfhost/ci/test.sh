#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs the self-hosted Compose kit (infra/compose/selfhost/) from
# scratch, as docs/self-hosting/install.md does, then upgrades it, the same
# way on any Linux machine with Docker:
#
#   1. Build the images of the last release tag and of this commit.
#   2. ./fairfold install, a fairfold.env, a self-signed certificate, and
#      ./fairfold up on the last release's images.
#   3. Check both sites answer over HTTPS with HSTS, plain HTTP redirects,
#      and ./fairfold first-run makes an organisation and emails its
#      administrator through a relay that requires STARTTLS.
#   4. Upgrade to this commit's images as ./fairfold upgrade does, with
#      the data kept: the slug stays taken, the mail check arrives, and a
#      new organisation's invitation arrives. Check a certificate
#      challenge is served.
#
# ./fairfold pull, which checks signatures against the public registry, is
# the one step not run: these images are built here and never signed. With
# no release tag yet, both installs use this commit's images.

set -euo pipefail

root=$(cd "$(dirname "$0")/../../../.." && pwd)
work=$(mktemp -d)
kit=$work/kit
project=fairfold-ci-$$
mail_port=18025
https_port=18443
http_port=18080
console=console.fairfold.test
portal=portal.fairfold.test

cleanup() {
  if [ -x "$kit/fairfold" ]; then
    (cd "$kit" && ./fairfold compose --profile tools --profile drill down --volumes --remove-orphans >/dev/null 2>&1) || true
  fi
  git -C "$root" worktree remove --force "$work/previous" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() {
  echo "FAILED: $*" >&2
  if [ -x "$kit/fairfold" ]; then (cd "$kit" && ./fairfold compose logs --tail 80) >&2 || true; fi
  exit 1
}

build() { # source-tree tag
  docker build --quiet --file "$1/infra/docker/api.Dockerfile" --tag "$project/api:$2" "$1" >/dev/null
  for app in console portal; do
    docker build --quiet --file "$1/infra/docker/web.Dockerfile" --build-arg "APP=$app" \
      --tag "$project/$app:$2" "$1" >/dev/null
  done
  docker build --quiet --file "$1/infra/docker/backup.Dockerfile" --tag "$project/backup:$2" "$1" >/dev/null
  docker build --quiet --tag "$project/edge:$2" "$1/infra/proxy" >/dev/null
}

pin() { # tag
  local image
  for image in api console portal backup edge; do
    sed -i "/^TPS_IMAGE_${image^^}=/d" "$kit/fairfold.env"
    echo "TPS_IMAGE_${image^^}=$project/$image:$1" >>"$kit/fairfold.env"
  done
  sed -i '/^TPS_VERSION=/d' "$kit/fairfold.env"
  echo "TPS_VERSION=$1" >>"$kit/fairfold.env"
}

https() { # host path [curl options]
  curl --silent --show-error --cacert "$kit/certs/fullchain.pem" \
    --resolve "$1:$https_port:127.0.0.1" "${@:3}" "https://$1:$https_port$2"
}

# The number of messages Mailpit holds for an address.
mail_for() {
  curl --silent --fail "http://127.0.0.1:$mail_port/api/v1/search?query=to:$1" | node --eval \
    "let s='';process.stdin.on('data',(d)=>s+=d).on('end',()=>console.log(JSON.parse(s).messages_count))"
}

wait_for_mail() { # address count
  local tries=0
  until [ "$(mail_for "$1")" -ge "$2" ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 30 ] || fail "No invitation reached $1."
    sleep 2
  done
}

step "Build the images"
previous=$(git -C "$root" tag --list 'v*.*.*' --sort=-version:refname | head -n 1)
if [ -n "$previous" ]; then
  git -C "$root" worktree add --detach "$work/previous" "$previous" >/dev/null
  build "$work/previous" previous
  echo "Built $previous."
else
  echo "No release tag; the first install uses this commit's images too."
fi
build "$root" current
[ -n "$previous" ] || for image in api console portal backup edge; do
  docker tag "$project/$image:current" "$project/$image:previous"
done

step "Install the kit as a self-hoster would"
mkdir -p "$kit"
cp -r "$root/infra/compose/selfhost/." "$kit/"
rm -rf "$kit/ci"
(cd "$kit" && ./fairfold install)
mkdir -p "$work/mail"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Fairfold CI mail' \
  -addext 'subjectAltName=DNS:mailpit' -keyout "$work/mail/mail-key.pem" -out "$work/mail/mail.pem" 2>/dev/null
chmod 644 "$work/mail/"*.pem
cat >>"$kit/fairfold.env" <<SETTINGS
TPS_PROJECT=$project
TPS_CONSOLE_HOST=$console
TPS_PORTAL_HOST=$portal
TPS_SMTP_HOST=mailpit
TPS_SMTP_PORT=587
TPS_SMTP_TLS=starttls
TPS_SMTP_FROM=grants@fairfold.test
TPS_EXTRA_CA_FILE=$work/mail/mail.pem
TPS_BIND_ADDRESS=127.0.0.1
TPS_HTTP_PORT=$http_port
TPS_HTTPS_PORT=$https_port
SETTINGS
export TPS_COMPOSE_TEST_FILE="$root/infra/compose/selfhost/ci/compose.ci.yaml"
export TPS_CI_MAIL_CERTS="$work/mail" TPS_CI_MAIL_PORT=$mail_port
pin previous
(cd "$kit" && ./fairfold certificate self-signed)
[ "$(stat -c '%a' "$kit/secrets/auth_secret")" = 600 ] || fail "auth_secret is not private."
(cd "$kit" && ./fairfold up) || fail "./fairfold up"

step "Check the sites"
[ "$(https "$console" / --output /dev/null --write-out '%{http_code}')" = 200 ] || fail "The console did not answer."
[ "$(https "$portal" / --output /dev/null --write-out '%{http_code}')" = 200 ] || fail "The portal did not answer."
https "$console" / --head | grep -qi '^strict-transport-security: max-age=63072000' || fail "No HSTS on the console."
redirect=$(curl --silent --output /dev/null --write-out '%{http_code} %{redirect_url}' \
  --resolve "$console:$http_port:127.0.0.1" "http://$console:$http_port/ci")
[ "$redirect" = "308 https://$console:$https_port/ci" ] || fail "Plain HTTP answered $redirect."
(cd "$kit" && ./fairfold status) || fail "./fairfold status"

step "First run: an organisation and its administrator"
# The last release's images have no mail check, so this one skips it.
(cd "$kit" && ./fairfold first-run --slug ci-trust --name 'CI Trust' --admin-email admin@ci-trust.test \
  --modules grants --skip-mail-check) || fail "./fairfold first-run"
wait_for_mail admin@ci-trust.test 1
echo "The invitation reached admin@ci-trust.test through STARTTLS."

step "Upgrade to this commit's images"
cp "$kit/fairfold.env" "$kit/fairfold.env.previous"
pin current
(cd "$kit" && ./fairfold up) || fail "The upgrade's ./fairfold up"
(cd "$kit" && ./fairfold status) || fail "./fairfold status after the upgrade"
if (cd "$kit" && ./fairfold create-tenant --slug ci-trust --name 'CI Trust' \
  --admin-email other@ci-trust.test --modules grants) 2>"$work/taken"; then
  fail "The upgrade lost the first organisation: its slug was free again."
fi
grep -q 'already taken' "$work/taken" || fail "create-tenant failed for another reason: $(cat "$work/taken")"
# The mail check is newer than the last release, so it runs on this commit's images.
(cd "$kit" && ./fairfold mail-test --to it@fairfold.test) || fail "./fairfold mail-test"
wait_for_mail it@fairfold.test 1
(cd "$kit" && ./fairfold create-tenant --slug second-fund --name 'Second Fund' \
  --admin-email admin@second-fund.test --modules grants,crm) || fail "create-tenant after the upgrade"
# The mail check, then the invitation.
wait_for_mail admin@second-fund.test 2

step "Certificate challenges on plain HTTP"
token=ci-token-0123456789abcdef
mkdir -p "$kit/acme/.well-known/acme-challenge"
chmod -R a+rX "$kit/acme"
echo "challenge-answer" >"$kit/acme/.well-known/acme-challenge/$token"
chmod 644 "$kit/acme/.well-known/acme-challenge/$token"
answer=$(curl --silent --fail --resolve "$console:$http_port:127.0.0.1" \
  "http://$console:$http_port/.well-known/acme-challenge/$token") || fail "The challenge was not served."
[ "$answer" = challenge-answer ] || fail "The challenge answered: $answer"

step "Passed: install, first run, upgrade from ${previous:-this commit} and challenges"

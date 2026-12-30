#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs the self-hosted Compose kit (infra/compose/selfhost/) from
# scratch, as docs/self-hosting/install.md does, then upgrades it, the same
# way on any Linux machine with Docker:
#
#   1. Build the images of the last release tag and of this commit.
#   2. The last release's own kit: ./fairfold install, a fairfold.env, a
#      self-signed certificate, and ./fairfold up on its images.
#   3. Check both sites answer over HTTPS with HSTS, plain HTTP redirects,
#      and ./fairfold first-run makes an organisation and emails its
#      administrator through a relay that requires STARTTLS.
#   4. Move to this commit's kit as docs/self-hosting/upgrade.md does, and
#      upgrade to its images with the data kept: the slug stays taken, the
#      mail check arrives, and a new organisation's invitation arrives. The
#      old API keeps answering until it is replaced; after that the database
#      refuses a plain connection and one that trusts another certificate.
#      The file store takes up the new kit's keys (#461), which step 8 uses.
#      Change the auth secret as the runbook does, and check a certificate
#      challenge is served.
#   5. Turn on forms on other websites with TPS_EMBED_HOST: the embed host
#      answers for one organisation's public routes and nothing else.
#   6. Turn on the outgoing proxy with TPS_EGRESS_PROXY: the API has no way
#      out of its own, mail still arrives, a host that is not on the list is
#      refused and named in the proxy's log. It stays on for the backups.
#   7. ./fairfold backup to a store with object lock over TLS from a
#      private authority, then ./fairfold restore-drill, whose row and
#      organisation counts must match the live database's. A second backup
#      the same day does nothing; ./fairfold backup --now takes another.
#   8. ./fairfold restore of the first backup over the running install, then
#      again onto a server that has lost its database and files. Each time
#      the organisations and a file are back as the backup held them, what
#      came later is gone, and the app's own roles can use the result.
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
# A site of its own: the embed host may not share the others' domain.
embed=forms.embeds.test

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
installed=$root
[ -z "$previous" ] || installed=$work/previous
cp -r "$installed/infra/compose/selfhost/." "$kit/"
rm -rf "$kit/ci"
(cd "$kit" && ./fairfold install)
mkdir -p "$work/mail"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Fairfold CI mail' \
  -addext 'subjectAltName=DNS:mailpit' -keyout "$work/mail/mail-key.pem" -out "$work/mail/mail.pem" 2>/dev/null
chmod 644 "$work/mail/"*.pem
# The backup store: its own certificate, one identity, and the signing keys its servers share.
mkdir -p "$work/store"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Fairfold CI backup store' \
  -addext 'subjectAltName=DNS:backup-store,DNS:localhost' \
  -keyout "$work/store/store-key.pem" -out "$work/store/store.pem" 2>/dev/null
store_secret=$(openssl rand -hex 24)
printf '{"identities":[{"name":"ci-backup","credentials":[{"accessKey":"ci-backup","secretKey":"%s"}],"actions":["Admin:ci-backups","Read:ci-backups","Write:ci-backups","List:ci-backups","Tagging:ci-backups"]}]}' \
  "$store_secret" >"$work/store/identities.json"
for key in signing signing.read filer_signing filer_signing.read; do
  printf '[jwt.%s]\nkey = "%s"\n' "$key" "$(openssl rand -hex 16)"
done >"$work/store/security.toml"
chmod 644 "$work/store/"*
cat >>"$kit/fairfold.env" <<SETTINGS
TPS_PROJECT=$project
TPS_CONSOLE_HOST=$console
TPS_PORTAL_HOST=$portal
TPS_SMTP_HOST=mailpit
TPS_SMTP_PORT=587
TPS_SMTP_TLS=starttls
TPS_SMTP_FROM=grants@fairfold.test
# Mailpit catches everything, the .test addresses included.
TPS_SMTP_SKIP_TEST_DOMAINS=0
TPS_EXTRA_CA_FILE=$work/mail/mail.pem
TPS_BIND_ADDRESS=127.0.0.1
TPS_HTTP_PORT=$http_port
TPS_HTTPS_PORT=$https_port
SETTINGS
export TPS_COMPOSE_TEST_FILE="$root/infra/compose/selfhost/ci/compose.ci.yaml"
export TPS_CI_MAIL_CERTS="$work/mail" TPS_CI_MAIL_PORT=$mail_port TPS_CI_STORE_DIR="$work/store"
pin previous
(cd "$kit" && ./fairfold certificate self-signed)
# The daily renewal line, with no Let's Encrypt certificate: it says so and succeeds.
# Kept first, so grep stopping at its match cannot fail the command under pipefail.
renewed="$(cd "$kit" && ./fairfold certificate renew)" ||
  fail "./fairfold certificate renew with our own certificate"
printf '%s\n' "$renewed" | grep -q "No Let's Encrypt certificate to renew" ||
  fail "./fairfold certificate renew with our own certificate"
[ "$(stat -c '%a' "$kit/secrets/auth_secret")" = 600 ] || fail "auth_secret is not private."
(cd "$kit" && ./fairfold up) || fail "./fairfold up"

step "Check the sites"
[ "$(https "$console" / --output /dev/null --write-out '%{http_code}')" = 200 ] || fail "The console did not answer."
[ "$(https "$portal" / --output /dev/null --write-out '%{http_code}')" = 200 ] || fail "The portal did not answer."
https "$console" / --head | grep -qi '^strict-transport-security: max-age=63072000' || fail "No HSTS on the console."
redirect=$(curl --silent --output /dev/null --write-out '%{http_code} %{redirect_url}' \
  --resolve "$console:$http_port:127.0.0.1" "http://$console:$http_port/ci")
[ "$redirect" = "308 https://$console:$https_port/ci" ] || fail "Plain HTTP answered $redirect."
status=$(cd "$kit" && ./fairfold status) || fail "./fairfold status"
printf '%s\n' "$status"
printf '%s\n' "$status" | grep -q '^SERVICE  *STATE  *HEALTH$' || fail "./fairfold status printed no heading."
printf '%s\n' "$status" | grep -q '^migrate  *exited' || fail "./fairfold status left out the migrations job."
if (cd "$kit" && ./fairfold down -v >/dev/null 2>&1); then fail "./fairfold down -v was not refused."; fi

step "First run: an organisation and its administrator"
# The last release's images have no mail check, so this one skips it.
(cd "$kit" && ./fairfold first-run --slug ci-trust --name 'CI Trust' --admin-email admin@ci-trust.test \
  --modules grants --skip-mail-check) || fail "./fairfold first-run"
wait_for_mail admin@ci-trust.test 1
echo "The invitation reached admin@ci-trust.test through STARTTLS."

step "Upgrade to this commit's kit and images"
# As upgrade.md says: the new release's kit, with the old one's files.
old_kit=$kit kit=$work/kit-new
mkdir -p "$kit"
cp -r "$root/infra/compose/selfhost/." "$kit/"
rm -rf "$kit/ci"
cp -a "$old_kit/fairfold.env" "$old_kit/secrets" "$old_kit/certs" "$old_kit/acme" "$kit/"
(cd "$kit" && ./fairfold install) || fail "The new kit's ./fairfold install"
api_ready() { (cd "$kit" && ./fairfold compose exec -T api node --eval \
  "fetch('http://127.0.0.1:3000/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"); }
# How app_api gets on when it connects with these libpq settings: t with TLS.
connects() { # settings
  # shellcheck disable=SC2016 # Expanded in the container.
  (cd "$kit" && ./fairfold compose exec -T postgres sh -c \
    'PGPASSWORD=$(cat) psql "host=postgres dbname=tps user=app_api $1" -At \
      -c "SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()"' sh "$1" <"$kit/secrets/app_api_password")
}
trusted='sslmode=verify-full sslrootcert=/run/secrets/database_certificate'
# Any command that connects restarts a database that has no certificate yet.
# This one changes nothing else, and the old API must live through it.
if (cd "$kit" && ./fairfold create-tenant --slug ci-trust --name 'CI Trust' --skip-mail-check \
  --admin-email other@ci-trust.test --modules grants) 2>"$work/taken"; then
  fail "The new kit lost the first organisation: its slug was free again."
fi
grep -q 'already taken' "$work/taken" || fail "create-tenant failed for another reason: $(cat "$work/taken")"
[ "$(connects "$trusted")" = t ] || fail "The database did not take a connection that checks its certificate."
for _ in $(seq 15); do api_ready && break; sleep 2; done
api_ready || fail "The old API did not come back after the database restarted with its certificate."
cp "$kit/fairfold.env" "$kit/fairfold.env.previous"
pin current
(cd "$kit" && ./fairfold up) || fail "The upgrade's ./fairfold up"
(cd "$kit" && ./fairfold status) || fail "./fairfold status after the upgrade"
encrypted_only() {
  [ "$(connects "$trusted")" = t ] || fail "app_api could not connect with TLS."
  if connects 'sslmode=disable' >/dev/null 2>"$work/plain"; then fail "The database took an unencrypted connection."; fi
  grep -q 'pg_hba.conf rejects connection' "$work/plain" || fail "A plain connection failed for another reason: $(cat "$work/plain")"
  if connects 'sslmode=verify-full sslrootcert=/etc/ssl/certs/ssl-cert-snakeoil.pem' >/dev/null 2>"$work/untrusted"; then
    fail "A client that trusts another certificate connected."
  fi
  grep -q 'certificate verify failed' "$work/untrusted" || fail "The untrusted certificate failed for another reason: $(cat "$work/untrusted")"
}
encrypted_only
before=$(cat "$kit/secrets/database_certificate")
(cd "$kit" && ./fairfold certificate database) || fail "./fairfold certificate database"
[ "$before" != "$(cat "$kit/secrets/database_certificate")" ] || fail "The database's certificate is the same as before."
encrypted_only
api_ready || fail "The API is not ready after the database's certificate changed."
if (cd "$kit" && ./fairfold create-tenant --slug ci-trust --name 'CI Trust' \
  --admin-email other@ci-trust.test --modules grants) 2>"$work/taken"; then
  fail "The upgrade lost the first organisation: its slug was free again."
fi
grep -q 'already taken' "$work/taken" || fail "create-tenant failed for another reason: $(cat "$work/taken")"
# Nobody accepted the first invitation, so the operator can send another,
# which revokes the first.
invited="$(cd "$kit" && ./fairfold invite-admin --slug ci-trust --admin-email lead@ci-trust.test)" ||
  fail "./fairfold invite-admin"
printf '%s\n' "$invited" | grep -q 'Revoked 1 earlier invitation' ||
  fail "invite-admin did not revoke the first invitation: $invited"
wait_for_mail lead@ci-trust.test 1
# The mail check is newer than the last release, so it runs on this commit's images.
(cd "$kit" && ./fairfold mail-test --to it@fairfold.test) || fail "./fairfold mail-test"
wait_for_mail it@fairfold.test 1
(cd "$kit" && ./fairfold create-tenant --slug second-fund --name 'Second Fund' \
  --admin-email admin@second-fund.test --modules grants,crm) || fail "create-tenant after the upgrade"
# The mail check, then the invitation.
wait_for_mail admin@second-fund.test 2

step "Change the auth secret"
# As docs/runbooks/secret-rotation.md does it: the new version beside the
# old one, then the switch, the re-encryption, and the old version taken away.
auth_versions() { (cd "$kit" && ./fairfold compose exec -T api sh -c 'env | grep "^TPS_AUTH_SECRET.*=." | sort | tr "\n" " "'); }
rotate_to() { sed -i '/^TPS_AUTH_SECRET_CURRENT=/d' "$kit/fairfold.env"; echo "TPS_AUTH_SECRET_CURRENT=$1" >>"$kit/fairfold.env"; }
(umask 077 && openssl rand -base64 48 >"$kit/secrets/auth_secret_2")
if (cd "$kit" && ./fairfold up) >/dev/null 2>"$work/rotation.err"; then fail "Two versions of the auth secret were accepted with neither named."; fi
grep -q 'so set TPS_AUTH_SECRET_CURRENT' "$work/rotation.err" || fail "The two versions failed for another reason: $(cat "$work/rotation.err")"
rotate_to 1
(cd "$kit" && ./fairfold up) || fail "./fairfold up with a second version of the auth secret"
rotate_to 2
(cd "$kit" && ./fairfold up) || fail "./fairfold up with the second version current"
[ "$(auth_versions)" = 'TPS_AUTH_SECRET_2_FILE=/run/secrets/auth_secret_2 TPS_AUTH_SECRET_CURRENT=2 TPS_AUTH_SECRET_FILE=/run/secrets/auth_secret ' ] ||
  fail "The API was given: $(auth_versions)"
sealed="$(cd "$kit" && ./fairfold compose exec -T api node apps/api/src/auth/rotation/reencrypt-secrets.ts)" || fail "The re-encryption command"
grep -q '^Re-encrypted 0 TOTP secrets to key version 2' <<<"$sealed" || fail "The re-encryption command said: $sealed"
mv "$kit/secrets/auth_secret" "$work/auth_secret.old"
(cd "$kit" && ./fairfold install && ./fairfold up) || fail "./fairfold up without the first version"
[ ! -e "$kit/secrets/auth_secret" ] || fail "./fairfold install made the retired auth secret again."
[ "$(auth_versions)" = 'TPS_AUTH_SECRET_2_FILE=/run/secrets/auth_secret_2 TPS_AUTH_SECRET_CURRENT=2 ' ] ||
  fail "The API was given: $(auth_versions)"
api_ready || fail "The API is not ready on the second version alone."

step "Certificate challenges on plain HTTP"
token=ci-token-0123456789abcdef
mkdir -p "$kit/acme/.well-known/acme-challenge"
chmod -R a+rX "$kit/acme"
echo "challenge-answer" >"$kit/acme/.well-known/acme-challenge/$token"
chmod 644 "$kit/acme/.well-known/acme-challenge/$token"
answer=$(curl --silent --fail --resolve "$console:$http_port:127.0.0.1" \
  "http://$console:$http_port/.well-known/acme-challenge/$token") || fail "The challenge was not served."
[ "$answer" = challenge-answer ] || fail "The challenge answered: $answer"

step "Forms on other websites"
[ "$(https "$embed" / --insecure --output /dev/null --write-out '%{http_code}' 2>/dev/null || true)" != 200 ] ||
  fail "The embed host answered before it was turned on."
echo "TPS_EMBED_HOST=forms.fairfold.test" >>"$kit/fairfold.env"
if (cd "$kit" && ./fairfold up) >/dev/null 2>"$work/embed.err"; then fail "An embed host on the console's own domain was accepted."; fi
grep -q 'must be on a different domain' "$work/embed.err" || fail "The embed host failed for another reason: $(cat "$work/embed.err")"
sed -i "s/^TPS_EMBED_HOST=.*/TPS_EMBED_HOST=$embed/" "$kit/fairfold.env"
(cd "$kit" && ./fairfold check --skip-backup --disk-percent 100) >"$work/embed-check.out" &&
  fail "./fairfold check passed a certificate without the embed host."
grep -q "^FAIL  Certificate: it does not name $embed" "$work/embed-check.out" || fail "./fairfold check did not say the embed host is missing."
rm "$kit/certs/"*.pem
(cd "$kit" && ./fairfold certificate self-signed && ./fairfold up) || fail "./fairfold up with an embed host"
https "$embed" /ci-trust --head >"$work/embed.headers" || fail "The embed host did not answer."
grep -qi "^content-security-policy: .*frame-ancestors 'none'" "$work/embed.headers" ||
  fail "The embed page may be framed though no website is listed: $(cat "$work/embed.headers")"
[ "$(https "$embed" /embed.js --output /dev/null --write-out '%{http_code}')" = 200 ] || fail "The resize script was not served."
https "$embed" /api/public/tenants/ci-trust --fail --output /dev/null || fail "The embed host does not reach the API's public routes."
for path in /api/auth/session /api/console/forms /api/public/tenants/ci-trust/rounds; do
  [ "$(https "$embed" "$path" --output /dev/null --write-out '%{http_code}')" = 404 ] || fail "The embed host answered $path."
done
(cd "$kit" && ./fairfold status >/dev/null) || fail "./fairfold status with an embed host"

step "The outgoing proxy"
# What the API gets when it asks the proxy for a host: opened, or the refusal.
asks_for() { # host port
  (cd "$kit" && ./fairfold compose exec -T api node --input-type=module --eval "
    const { egressProxy, openTunnel, PUBLIC_PORT } = await import('/app/apps/api/src/outbound/tunnel.ts');
    const code = await openTunnel(egressProxy(PUBLIC_PORT), { host: '$1', port: $2 }, 10000)
      .then(() => 'opened', (error) => error.code);
    console.log(code);
    process.exit(0);")
}
printf 'TPS_EGRESS_PROXY=on\nTPS_EGRESS_ALLOW=https://hooks.example.org\n' >>"$kit/fairfold.env"
if (cd "$kit" && ./fairfold up) >/dev/null 2>"$work/egress.err"; then fail "A web address was accepted on the proxy's list."; fi
grep -q 'TPS_EGRESS_ALLOW cannot hold https://hooks.example.org' "$work/egress.err" ||
  fail "The proxy's list failed for another reason: $(cat "$work/egress.err")"
sed -i 's|^TPS_EGRESS_ALLOW=.*|TPS_EGRESS_ALLOW=hooks.example.org, *.example.net:8443|' "$kit/fairfold.env"
(cd "$kit" && ./fairfold up) || fail "./fairfold up with the outgoing proxy"
(cd "$kit" && ./fairfold status >/dev/null) || fail "./fairfold status with the outgoing proxy"
for service in api worker freshclam; do
  if (cd "$kit" && ./fairfold compose exec -T "$service" sh -c 'cat /proc/net/route') | awk '$2 == "00000000" { found = 1 } END { exit !found }'; then
    fail "$service still has a way out of its own."
  fi
done
(cd "$kit" && ./fairfold mail-test --to proxied@fairfold.test) || fail "./fairfold mail-test through the outgoing proxy"
wait_for_mail proxied@fairfold.test 1
[ "$(asks_for elsewhere.example.org 443)" = host_not_allowed ] || fail "The proxy did not refuse a host that is not on its list."
# The relay is for mail alone: an address someone enters cannot reach it.
[ "$(asks_for mailpit 587)" = host_not_allowed ] || fail "The mail relay could be reached as an ordinary host."
for _ in $(seq 15); do
  (cd "$kit" && ./fairfold compose logs --no-log-prefix egress) >"$work/egress.log"
  grep -q '"target":"database.clamav.net"' "$work/egress.log" && break
  sleep 2
done
grep -q '"outcome":"refused","target":"elsewhere.example.org","port":443' "$work/egress.log" ||
  fail "The proxy's log does not name what it refused: $(cat "$work/egress.log")"
grep -q '"outcome":"opened","target":"mailpit","port":587' "$work/egress.log" || fail "The mail did not go through the proxy."
grep -q '"target":"database.clamav.net"' "$work/egress.log" || fail "The virus signatures did not go through the proxy."

step "Off-site backup and the restore drill"
# A throwaway age key pair, made with the backup image's own age-keygen.
docker run --rm --entrypoint /usr/bin/age-keygen "$project/backup:current" >"$work/backup-key" 2>/dev/null
chmod 600 "$work/backup-key"
grep -o 'age1[0-9a-z]*' "$work/backup-key" >"$kit/backup-recipients.txt"
(umask 077 && printf '[default]\naws_access_key_id = ci-backup\naws_secret_access_key = %s\n' "$store_secret" \
  >"$kit/secrets/backup_store_credentials")
cat >>"$kit/fairfold.env" <<SETTINGS
TPS_BACKUP_STORE_ENDPOINT=https://backup-store:8333
TPS_BACKUP_STORE_REGION=us-east-1
TPS_BACKUP_STORE_BUCKET=ci-backups
TPS_BACKUP_STORE_CA_FILE=$work/store/store.pem
TPS_BACKUP_KEY_ID=ci-backup-key
SETTINGS
# The bucket, with versioning and object lock from the start. A provider makes
# it, so this goes straight to the store and leaves the proxy as it was: it
# started before the store was set, and ./fairfold backup has to see to that.
docker run --rm --network "${project}_outbound" --user "$(id -u)" --env HOME=/tmp \
  --volume "$kit/secrets/backup_store_credentials:/tmp/credentials:ro" --volume "$work/store/store.pem:/tmp/store.pem:ro" \
  --env AWS_SHARED_CREDENTIALS_FILE=/tmp/credentials --env AWS_CA_BUNDLE=/tmp/store.pem \
  --entrypoint /usr/local/bin/aws "$project/backup:current" \
  --endpoint-url https://backup-store:8333 --region us-east-1 \
  s3api create-bucket --bucket ci-backups --object-lock-enabled-for-bucket >/dev/null ||
  fail "The backup store refused the bucket."
live_psql() { (cd "$kit" && ./fairfold compose exec -T postgres psql --username=postgres --dbname=tps -At -v ON_ERROR_STOP=1 "$@"); }
# One call to the kit's own file store, as the key named, with $file_text in /tmp/upload.
file_store() { # key its-secret call...
  (cd "$kit" && ./fairfold compose --progress quiet run --rm --no-deps --no-TTY --entrypoint /bin/sh \
    --env "AWS_ACCESS_KEY_ID=$1" --env "AWS_SECRET_ACCESS_KEY=$(cat "$kit/secrets/$2")" \
    --env AWS_REQUEST_CHECKSUM_CALCULATION=when_required --env "FILE_TEXT=$file_text" backup -c \
    "printf '%s' \"\$FILE_TEXT\" >/tmp/upload; /usr/local/bin/aws --endpoint-url http://seaweedfs:8333 --region us-east-1 ${*:3}")
}
# An uploaded file as the API leaves one: its bytes in the store and its row, by a member.
file_text='A file someone uploaded, for the restore.'
file_id=$(cat /proc/sys/kernel/random/uuid)
tenant_id=$(live_psql -c "SELECT id FROM app.tenant WHERE slug = 'ci-trust'")
file_key=clean/$tenant_id/$file_id
file_store tps-write storage_write_secret_key s3api put-object --bucket tps-files --key "$file_key" --body /tmp/upload >/dev/null ||
  fail "The file store refused the file."
live_psql >/dev/null <<SQL || fail "Could not add the file's row."
BEGIN;
SET LOCAL session_replication_role = replica;
WITH account AS (INSERT INTO auth."user" (email) VALUES ('member@ci-trust.test') RETURNING id),
     member AS (INSERT INTO app.membership (tenant_id, user_id, roles, status)
                SELECT '$tenant_id', id, '{tenant_admin}', 'active' FROM account RETURNING id)
INSERT INTO app.file (id, tenant_id, name, content_type, size_bytes, sha256, storage_key, scan_state,
                      scanned_at, created_by)
SELECT '$file_id', '$tenant_id', 'upload.csv', 'text/csv', ${#file_text},
       decode('$(printf '%s' "$file_text" | sha256sum | cut -d' ' -f1)', 'hex'), '$file_key', 'clean', now(), id
  FROM member;
COMMIT;
SQL
# Nothing writes while the snapshot is taken and counted, so the drill's counts can be compared.
(cd "$kit" && ./fairfold compose stop api worker >/dev/null) || fail "Could not stop the api and worker."
# On a failure the job prints only a code, so the same calls are made again here with their errors shown.
store_diagnosis() {
  # shellcheck disable=SC2016 # Expanded in the container.
  (cd "$kit" && ./fairfold compose run --rm --no-deps --entrypoint /bin/sh backup -c '
    /usr/local/bin/aws --version
    printf "[default]\nrequest_checksum_calculation = when_required\n" >/tmp/client-config
    echo probe >/tmp/probe
    for call in get-bucket-versioning get-object-lock-configuration "put-object --key probes/ci --body /tmp/probe"; do
      echo "$call:"
      env -i HOME=/tmp HTTPS_PROXY="$TPS_BACKUP_STORE_PROXY" AWS_CONFIG_FILE=/tmp/client-config AWS_SHARED_CREDENTIALS_FILE=/run/secrets/backup_store_credentials \
        AWS_CA_BUNDLE="$TPS_BACKUP_STORE_CA_FILE" /usr/local/bin/aws s3api $call --bucket ci-backups \
        --endpoint-url https://backup-store:8333 --region us-east-1 --output json
    done') >&2 || true
}
(cd "$kit" && ./fairfold backup) >"$work/backup.out" ||
  { cat "$work/backup.out" >&2; store_diagnosis; fail "./fairfold backup"; }
grep -q '"outcome":"ok"' "$work/backup.out" || fail "The backup did not finish: $(cat "$work/backup.out")"
counts_sql="SELECT format('SELECT %L, tenant_id, count(*) FROM %s GROUP BY tenant_id;', c.oid::regclass, c.oid::regclass)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
  WHERE c.relkind = 'r' AND c.relforcerowsecurity ORDER BY 1"
live_psql -c "$counts_sql" | live_psql >"$work/live-counts" || fail "Could not count the live rows."
live_rows=$(awk -F'|' '{ total += $3 } END { print total + 0 }' "$work/live-counts")
# Changing the auth secret left an audit row that belongs to no organisation.
live_tenants=$(awk -F'|' '$2 != "" && !seen[$2]++ { found++ } END { print found + 0 }' "$work/live-counts")
[ "$live_tenants" = "$(live_psql -c 'SELECT count(*) FROM app.tenant')" ] || fail "The rows are of $live_tenants organisations, and the install holds another number."
(cd "$kit" && ./fairfold restore-drill --identity "$work/backup-key") | tee "$work/drill.out" ||
  fail "./fairfold restore-drill"
grep -q '^Every file matches its hash (1 files)\.$' "$work/drill.out" || fail "The drill did not check the file."
grep -q "Restored $live_rows rows in [0-9]* tenant tables for $live_tenants organisations." "$work/drill.out" ||
  fail "The drill's counts differ from the live database's $live_rows rows for $live_tenants organisations."
(cd "$kit" && ./fairfold backup) >"$work/second.out" || { cat "$work/second.out" >&2; fail "The second backup"; }
grep -q '"outcome":"already_complete"' "$work/second.out" || fail "A second backup the same day did more: $(cat "$work/second.out")"
(cd "$kit" && ./fairfold backup --now) >"$work/fresh.out" || { cat "$work/fresh.out" >&2; fail "./fairfold backup --now"; }
grep -q '"outcome":"ok"' "$work/fresh.out" || fail "backup --now took no fresh snapshot: $(cat "$work/fresh.out")"
(cd "$kit" && ./fairfold compose start api worker >/dev/null) || fail "Could not start the api and worker again."
# The monitoring check, now that a backup and a drill are on record. The
# runner's disk is not ours to keep free, so its limit is out of reach.
for _ in $(seq 30); do (cd "$kit" && ./fairfold check --quiet --disk-percent 100 >/dev/null 2>&1) && break; sleep 2; done
(cd "$kit" && ./fairfold check --disk-percent 100) | tee "$work/check.out" || fail "./fairfold check"
grep -q '^ok    Backups: the last one finished 0 hours ago\.$' "$work/check.out" || fail "./fairfold check did not see the backup."
grep -q '^ok    Restore drill: the last one was 0 days ago\.$' "$work/check.out" || fail "./fairfold check did not see the drill."
grep -q '^ok    Database: every connection is encrypted\.$' "$work/check.out" || fail "./fairfold check did not see the database's connections."
quiet=$(cd "$kit" && ./fairfold check --quiet --disk-percent 100) || fail "./fairfold check --quiet"
[ -z "$quiet" ] || fail "./fairfold check --quiet printed $quiet with nothing wrong."
(cd "$kit" && ./fairfold check --certificate-days 400 --disk-percent 100) >"$work/check-cert.out" &&
  fail "./fairfold check passed a certificate that ends within 400 days."
grep -q '^FAIL  Certificate: expires' "$work/check-cert.out" || fail "./fairfold check did not say why it failed."
(cd "$kit" && ./fairfold compose logs --no-log-prefix egress) | awk '/"outcome":"opened","target":"backup-store","port":8333/ { found = 1 } END { exit !found }' ||
  fail "The backups did not go through the proxy."
echo "Backed up and restored $live_rows rows for $live_tenants organisations; the second backup did nothing and --now took a fresh one."

step "Restore the backup for real"
# Since the first backup: another organisation, and the file lost from the store.
(cd "$kit" && ./fairfold create-tenant --slug third-fund --name 'Third Fund' \
  --admin-email admin@third-fund.test --modules grants --skip-mail-check) || fail "create-tenant before the restore"
snapshot=$(sed -n 's/.*"runId":"\([^"]*\)".*/\1/p' "$work/backup.out")
[ -n "$snapshot" ] || fail "The backup named no snapshot: $(cat "$work/backup.out")"
# Lost with the worker's own key, which must see whether the bucket keeps versions,
# list, look at and delete files, and never write one.
if file_store tps-removal storage_removal_secret_key s3api put-object --bucket tps-files --key "$file_key" \
  --body /tmp/upload >/dev/null 2>&1; then fail "The removal key can write files."; fi
for call in get-bucket-versioning "list-objects-v2 --prefix clean/" "head-object --key $file_key" "delete-object --key $file_key"; do
  file_store tps-removal storage_removal_secret_key s3api "$call" --bucket tps-files >/dev/null ||
    fail "The removal key was refused: ${call%% *}."
done
if file_store tps-read storage_read_secret_key s3 cp "s3://tps-files/$file_key" - >/dev/null 2>&1; then
  fail "The file store kept the file."
fi

if (cd "$kit" && ./fairfold erase-again) >"$work/erase-refused" 2>&1; then
  fail "erase-again ran outside restore mode."
fi
grep -q 'not in restore mode' "$work/erase-refused" || fail "erase-again failed for another reason: $(cat "$work/erase-refused")"
if (cd "$kit" && ./fairfold restore --identity "$work/backup-key") >"$work/restore-refused" 2>&1; then
  fail "restore replaced a live install without --replace."
fi
grep -q "already holds $((live_tenants + 1)) organisations" "$work/restore-refused" ||
  fail "restore failed for another reason: $(cat "$work/restore-refused")"
(cd "$kit" && ./fairfold status >/dev/null) || fail "The refused restore left the services stopped."

# What every restore must leave: the backup's organisations and no others, a
# running API and worker, the app's roles able to write, and the file.
check_restored() { # log
  grep -q "^Loaded $live_rows rows in [0-9]* tenant tables for $live_tenants organisations\.$" "$1" ||
    fail "The restore did not load the backup's $live_rows rows for $live_tenants organisations."
  grep -q "^Done for $live_tenants tenants\." "$1" || fail "The restore did not erase again in all $live_tenants organisations."
  grep -q '^Put back 1 files\.$' "$1" || fail "The restore did not put the file back."
  [ "$(live_psql -c 'SELECT active FROM app.restore_mode')" = f ] || fail "The restore left restore mode on."
  (cd "$kit" && ./fairfold status) || fail "./fairfold status after the restore"
  [ "$(file_store tps-read storage_read_secret_key s3 cp "s3://tps-files/$file_key" -)" = "$file_text" ] ||
    fail "The restored file is not the one backed up."
  if (cd "$kit" && ./fairfold create-tenant --slug ci-trust --name 'CI Trust' --admin-email other@ci-trust.test \
    --modules grants --skip-mail-check) 2>"$work/taken"; then
    fail "The restore lost the first organisation: its slug was free again."
  fi
  grep -q 'already taken' "$work/taken" || fail "create-tenant failed for another reason: $(cat "$work/taken")"
}
(cd "$kit" && ./fairfold restore --identity "$work/backup-key" --snapshot "$snapshot" --replace) 2>&1 |
  tee "$work/restore.out" || fail "./fairfold restore --replace"
check_restored "$work/restore.out"
[ -z "$(live_psql -c "SELECT FROM app.tenant WHERE slug = 'third-fund'")" ] || fail "The restore kept a later organisation."
kept=$(live_psql -c "SELECT datname FROM pg_database WHERE datname LIKE 'tps_before_%'")
[ -n "$kept" ] || fail "The restore did not keep the database it replaced."
echo "Restored the first backup over a running install, and kept the old database as $kept."

step "Restore onto a server that has lost everything but the kit's folder"
# Every container goes but the mail catcher and the backup store, which stand in for other companies' servers.
mapfile -t services < <(cd "$kit" && ./fairfold compose config --services | grep -v -x -e mailpit -e backup-store)
(cd "$kit" && ./fairfold compose rm --stop --force "${services[@]}" >/dev/null 2>&1) || fail "Could not remove the services."
docker volume rm "${project}_postgres-data" "${project}_seaweedfs-data" >/dev/null || fail "Could not remove the volumes."
(cd "$kit" && ./fairfold restore --identity "$work/backup-key" --snapshot "$snapshot") 2>&1 |
  tee "$work/restore-new.out" || fail "./fairfold restore on an empty server"
check_restored "$work/restore-new.out"
echo "Restored the same backup onto an empty server."

step "Passed: install, first run, upgrade from ${previous:-this commit}, challenges, embedded forms, outgoing proxy, backup, restore drill and two real restores"

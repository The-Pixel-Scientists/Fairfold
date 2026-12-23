#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ./fairfold restore-drill, inside the backup image: fetches the newest
# complete snapshot from the backup store, decrypts it with the identity the
# operator gave, checks every file's hash against the manifest, restores the
# dump and the key snapshot into the throwaway drill-postgres, and counts the
# rows of every table with forced row-level security, by tenant. It never
# writes to the live database or store. As infra/backup/test/restore.sh does.
# The Helm chart's restore-drill CronJob runs it too, from the backup image,
# with its throwaway server in the same pod (TPS_DRILL_HOST=127.0.0.1).

set -eu

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077

# A store with a private certificate authority (compose.backup-ca.yaml).
if [ -n "${TPS_BACKUP_STORE_CA_FILE:-}" ]; then export AWS_CA_BUNDLE="$TPS_BACKUP_STORE_CA_FILE"; fi

# The Compose kit's outgoing proxy, when it is on (compose.egress.yaml).
if [ -n "${TPS_BACKUP_STORE_PROXY:-}" ]; then export HTTPS_PROXY="$TPS_BACKUP_STORE_PROXY"; fi

# As the backup job sets its client (infra/backup/src/store.ts): a checksum
# only where an operation needs one, which every S3-compatible store accepts.
printf '[default]\nrequest_checksum_calculation = when_required\nresponse_checksum_validation = when_required\n' \
  >"$work/client-config"
export AWS_CONFIG_FILE="$work/client-config"

store() {
  AWS_SHARED_CREDENTIALS_FILE="$TPS_BACKUP_STORE_CREDENTIALS_FILE" \
    aws --endpoint-url "$TPS_BACKUP_STORE_ENDPOINT" --region "$TPS_BACKUP_STORE_REGION" "$@"
}

fetch() { # key output
  store s3 cp --only-show-errors "s3://$TPS_BACKUP_STORE_BUCKET/$1" "$2"
}

decrypt() { # input output
  age --decrypt -i "$TPS_DRILL_IDENTITY_FILE" -o "$2" "$1"
}

newest=$(store s3api list-object-versions --bucket "$TPS_BACKUP_STORE_BUCKET" --prefix manifests/ \
  --query 'Versions[?IsLatest].Key' --output text | tr '\t' '\n' | grep -v '^None$' | sort | tail -n 1)
[ -n "$newest" ] || { echo 'The backup store holds no complete snapshot.' >&2; exit 1; }
echo "Newest snapshot: $newest"

fetch "$newest" "$work/manifest.age"
decrypt "$work/manifest.age" "$work/manifest.json" ||
  { echo 'The identity does not open this snapshot: is it the key for its key id?' >&2; exit 1; }

field() {
  node --eval "const m = JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')); console.log($1)" \
    "$work/manifest.json"
}

files=0
field "m.files.map((f) => f.object.key + ' ' + f.contentSha256).join('\n')" >"$work/files"
while read -r key sha; do
  [ -n "$key" ] || continue
  fetch "$key" "$work/file.age"
  decrypt "$work/file.age" "$work/file"
  [ "$(sha256sum "$work/file" | cut -d' ' -f1)" = "$sha" ] ||
    { echo "A file does not match its hash: $key" >&2; exit 1; }
  rm -f "$work/file" "$work/file.age"
  files=$((files + 1))
done <"$work/files"
echo "Every file matches its hash ($files files)."

fetch "$(field 'm.dumps[0].object.key')" "$work/dump.age"
decrypt "$work/dump.age" "$work/dump"
rm -f "$work/dump.age"
fetch "$(field 'm.keySnapshot.key')" "$work/keys.age"
decrypt "$work/keys.age" "$work/keys"

host=${TPS_DRILL_HOST:-drill-postgres}
printf '%s:5432:tps:postgres:%s\n' "$host" "$(cat "$TPS_DRILL_POSTGRES_PASSWORD_FILE")" >"$work/pgpass"
export PGPASSFILE="$work/pgpass"
target="host=$host port=5432 dbname=tps user=postgres"
# The Compose kit's throwaway server has the install's certificate. The
# chart's is in the same pod, on loopback, and has none.
if [ -n "${TPS_DRILL_TLS_CA_FILE:-}" ]; then
  target="$target sslmode=verify-full sslrootcert=$TPS_DRILL_TLS_CA_FILE"
else
  target="$target sslmode=disable"
fi
bin=/usr/lib/postgresql/17/bin

# The backup image's client is PostgreSQL 17, newer than the server, as
# pg_dump must be. Its pg_restore begins by setting transaction_timeout,
# which PostgreSQL 16 does not have, so connecting it straight to an older
# server stops at once. The archive goes through as SQL instead, with that
# one line taken out of its preamble, and psql stops at the first error, as
# --exit-on-error would. pg_restore's own result is kept, because the shell
# reports only the last command of a pipeline.
restore() { # pg_restore's options, then the archive
  rm -f "$work/unpacked"
  { "$bin/pg_restore" --file=- "$@" && : >"$work/unpacked"; } |
    awk 'NR <= 40 && $0 == "SET transaction_timeout = 0;" { next } { print }' |
    "$bin/psql" "$target" --no-psqlrc --quiet -v ON_ERROR_STOP=1 >/dev/null
  [ -f "$work/unpacked" ] || { echo 'pg_restore could not read the archive.' >&2; exit 1; }
}
# The roles script has already made schema ext and pg_trgm in it, as it does
# for every database, so the dump's own entries for them are left out.
"$bin/pg_restore" --list "$work/dump" |
  grep -v -E '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - ext |EXTENSION - pg_trgm |COMMENT - EXTENSION pg_trgm )' >"$work/dump.list"
restore --no-owner --no-privileges --use-list="$work/dump.list" "$work/dump"
restore --data-only --disable-triggers "$work/keys"

counts_sql="SELECT format('SELECT %L, tenant_id, count(*) FROM %s GROUP BY tenant_id;', c.oid::regclass, c.oid::regclass)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
  WHERE c.relkind = 'r' AND c.relforcerowsecurity ORDER BY 1"
"$bin/psql" "$target" -At -v ON_ERROR_STOP=1 -c "$counts_sql" |
  "$bin/psql" "$target" -At -v ON_ERROR_STOP=1 >"$work/counts"
tables=$(cut -d'|' -f1 "$work/counts" | sort -u | wc -l)
tenants=$(cut -d'|' -f2 "$work/counts" | sort -u | wc -l)
rows=$(awk -F'|' '{ total += $3 } END { print total + 0 }' "$work/counts")
echo "Restored $rows rows in $tables tenant tables for $tenants organisations."
"$bin/psql" "$target" -At -c 'SHOW server_version' | sed 's/^/Restored onto PostgreSQL /'

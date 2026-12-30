# shellcheck shell=sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Reading a snapshot from the off-site backup store, for restore-drill.sh and
# restore.sh, which source this inside the backup image. It fetches and
# decrypts with the identity the operator gave, and loads a dump into a
# PostgreSQL server as its superuser, with every owner and access right the
# dump holds: the app's roles can use nothing without them.
#
# Reads TPS_BACKUP_STORE_* and TPS_DRILL_*, and leaves its scratch files in
# $work, which it removes on exit.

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

newest_manifest() {
  store s3api list-object-versions --bucket "$TPS_BACKUP_STORE_BUCKET" --prefix manifests/ \
    --query 'Versions[?IsLatest].Key' --output text >"$work/manifests" ||
    { echo 'The backup store could not be read.' >&2; exit 1; }
  tr '\t' '\n' <"$work/manifests" | sed '/^None$/d' | sort | tail -n 1
}

open_manifest() { # key output
  fetch "$1" "$work/manifest.age"
  decrypt "$work/manifest.age" "$2" ||
    { echo 'The identity does not open this snapshot: is it the key for its key id?' >&2; exit 1; }
}

field() { # manifest expression
  node --eval "const m = JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')); console.log($2)" "$1"
}

fetch_file() { # key sha256: the decrypted file is $work/file
  fetch "$1" "$work/file.age"
  decrypt "$work/file.age" "$work/file"
  rm -f "$work/file.age"
  [ "$(sha256sum "$work/file" | cut -d' ' -f1)" = "$2" ] ||
    { echo "A file does not match its hash: $1" >&2; exit 1; }
}

fetch_dump() { # manifest
  fetch "$(field "$1" 'm.dumps[0].object.key')" "$work/dump.age"
  decrypt "$work/dump.age" "$work/dump"
  rm -f "$work/dump.age"
}

fetch_keys() { # manifest
  fetch "$(field "$1" 'm.keySnapshot.key')" "$work/keys.age"
  decrypt "$work/keys.age" "$work/keys"
}

bin=/usr/lib/postgresql/17/bin

connect_to() { # host database: sets $target
  printf '%s:5432:%s:postgres:%s\n' "$1" "$2" "$(cat "$TPS_DRILL_POSTGRES_PASSWORD_FILE")" >"$work/pgpass"
  export PGPASSFILE="$work/pgpass"
  target="host=$1 port=5432 dbname=$2 user=postgres"
  # The Compose kit's servers have the install's certificate. The chart's
  # throwaway one is in the same pod, on loopback, and has none.
  if [ -n "${TPS_DRILL_TLS_CA_FILE:-}" ]; then
    target="$target sslmode=verify-full sslrootcert=$TPS_DRILL_TLS_CA_FILE"
  else
    target="$target sslmode=disable"
  fi
}

query() { # psql's options
  "$bin/psql" "$target" --no-psqlrc -At -v ON_ERROR_STOP=1 "$@"
}

# The backup image's client is PostgreSQL 17, newer than the server, as
# pg_dump must be. Its pg_restore begins by setting transaction_timeout,
# which PostgreSQL 16 does not have, so connecting it straight to an older
# server stops at once. The archive goes through as SQL instead, with that
# one line taken out of its preamble, and psql stops at the first error, as
# --exit-on-error would. pg_restore's own result is kept, because the shell
# reports only the last command of a pipeline.
load() { # pg_restore's options, then the archive
  rm -f "$work/unpacked"
  { "$bin/pg_restore" --file=- "$@" && : >"$work/unpacked"; } |
    awk 'NR <= 40 && $0 == "SET transaction_timeout = 0;" { next } { print }' |
    "$bin/psql" "$target" --no-psqlrc --quiet -v ON_ERROR_STOP=1 >/dev/null
  [ -f "$work/unpacked" ] || { echo 'pg_restore could not read the archive.' >&2; exit 1; }
}

# The roles script has already made schema ext and pg_trgm in the database, as
# it does for every one, so the dump's own entries for them are left out.
load_dump() {
  "$bin/pg_restore" --list "$work/dump" |
    grep -v -E '^[0-9]+; [0-9]+ [0-9]+ (SCHEMA - ext |EXTENSION - pg_trgm |COMMENT - EXTENSION pg_trgm )' >"$work/dump.list"
  load --use-list="$work/dump.list" "$work/dump"
  load --data-only --disable-triggers "$work/keys"
}

# shellcheck disable=SC2034 # The scripts that source this print them.
count_rows() { # sets $tables, $tenants and $rows
  counts_sql="SELECT format('SELECT %L, tenant_id, count(*) FROM %s GROUP BY tenant_id;', c.oid::regclass, c.oid::regclass)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.relkind = 'r' AND c.relforcerowsecurity ORDER BY 1"
  query -c "$counts_sql" >"$work/counts.sql"
  query <"$work/counts.sql" >"$work/counts"
  tables=$(cut -d'|' -f1 "$work/counts" | sort -u | wc -l)
  # A row can belong to no organisation, such as the audit of a change of the auth secret.
  tenants=$(awk -F'|' '$2 != "" && !seen[$2]++ { found++ } END { print found + 0 }' "$work/counts")
  rows=$(awk -F'|' '{ total += $3 } END { print total + 0 }' "$work/counts")
}

# A dump loaded without its owners and access rights still has every row, and
# nothing can sign in to it. The API, the worker, sign-in and the job queue
# must each reach what they start with.
check_rights() {
  denied=$(query -c "SELECT string_agg(role || ' cannot use ' || relation, ', ') FROM (VALUES
      ('app_api', 'app.membership'), ('app_worker', 'app.tenant'),
      ('app_auth', 'auth.session'), ('app_queue', 'pgboss.job')) AS needed(role, relation)
    WHERE NOT has_schema_privilege(role, split_part(relation, '.', 1), 'USAGE')
       OR NOT has_any_column_privilege(role, relation, 'SELECT')")
  [ -z "$denied" ] || { echo "The restored database lost its access rights: $denied." >&2; exit 1; }
}

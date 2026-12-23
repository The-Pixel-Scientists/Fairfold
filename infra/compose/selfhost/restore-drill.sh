#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ./fairfold restore-drill, inside the backup image: fetches the newest
# complete snapshot from the backup store, decrypts it with the identity the
# operator gave, checks every file's hash against the manifest, restores the
# dump and the key snapshot into the throwaway drill-postgres as
# ./fairfold restore does into a real one, checks the app's roles can use it,
# and counts the rows of every table with forced row-level security, by
# tenant. It never writes to the live database or store.
# The Helm chart's restore-drill CronJob runs it too, from the backup image,
# with its throwaway server in the same pod (TPS_DRILL_HOST=127.0.0.1).

set -eu

# shellcheck source=infra/compose/selfhost/snapshot.sh
. "$(dirname "$0")/snapshot.sh"

newest=$(newest_manifest)
[ -n "$newest" ] || { echo 'The backup store holds no complete snapshot.' >&2; exit 1; }
echo "Newest snapshot: $newest"
open_manifest "$newest" "$work/manifest.json"

files=0
field "$work/manifest.json" "m.files.map((f) => f.object.key + ' ' + f.contentSha256).join('\n')" >"$work/files"
while read -r key sha; do
  [ -n "$key" ] || continue
  fetch_file "$key" "$sha"
  rm -f "$work/file"
  files=$((files + 1))
done <"$work/files"
echo "Every file matches its hash ($files files)."

fetch_dump "$work/manifest.json"
fetch_keys "$work/manifest.json"
connect_to "${TPS_DRILL_HOST:-drill-postgres}" tps
load_dump
check_rights
count_rows
echo "Restored $rows rows in $tables tenant tables for $tenants organisations."
query -c 'SHOW server_version' | sed 's/^/Restored onto PostgreSQL /'

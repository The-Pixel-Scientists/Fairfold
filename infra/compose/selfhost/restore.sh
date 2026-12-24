#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The backup store's part of ./fairfold restore, inside the backup image:
#
#   restore.sh database [<snapshot id>]   loads the snapshot's dump into
#       tps_restored, the empty database restore.ts prepare made, with the
#       newest key snapshot, so that a key destroyed since stays destroyed
#       (TPS_RESTORE_DATABASE where the install's database is not tps)
#   restore.sh files [<snapshot id>]      puts back the files that database
#       still points at, once people have been erased again, so an erased
#       person's file never comes back
#
# Without an id it takes the newest complete snapshot. The live database is
# not touched. TPS_DRILL_POSTGRES_PASSWORD_FILE holds the server's superuser
# password and TPS_BACKUP_SOURCE_CREDENTIALS_FILE the file store's write key,
# which ./fairfold gives this container for the length of a restore only.

set -eu

# shellcheck source=infra/compose/selfhost/snapshot.sh
. "$(dirname "$0")/snapshot.sh"

newest=$(newest_manifest)
[ -n "$newest" ] || { echo 'The backup store holds no complete snapshot.' >&2; exit 1; }
chosen=$newest
[ -z "${2:-}" ] || chosen=manifests/$2.age
connect_to "$TPS_DRILL_HOST" "${TPS_RESTORE_DATABASE:-tps_restored}"

case ${1:-} in
  database)
    echo "Snapshot: $(basename "$chosen" .age)"
    open_manifest "$chosen" "$work/manifest.json"
    open_manifest "$newest" "$work/newest.json"
    fetch_dump "$work/manifest.json"
    fetch_keys "$work/newest.json"
    load_dump
    check_rights
    count_rows
    echo "Loaded $rows rows in $tables tenant tables for $tenants organisations."
    ;;
  files)
    open_manifest "$chosen" "$work/manifest.json"
    query -c "SELECT tenant_id || '/' || id FROM app.file
      WHERE scan_state = 'clean' AND erased_at IS NULL AND released_at IS NULL" >"$work/wanted"
    field "$work/manifest.json" \
      "m.files.map((f) => f.tenantId + '/' + f.fileId + ' ' + f.object.key + ' ' + f.contentSha256).join('\n')" >"$work/files"
    files=0
    while read -r id key sha; do
      if [ -z "$id" ] || ! grep -q -x -F "$id" "$work/wanted"; then continue; fi
      fetch_file "$key" "$sha"
      env -u AWS_CA_BUNDLE AWS_SHARED_CREDENTIALS_FILE="$TPS_BACKUP_SOURCE_CREDENTIALS_FILE" \
        aws --endpoint-url "$TPS_STORAGE_ENDPOINT" --region "$TPS_STORAGE_REGION" \
        s3api put-object --bucket "$TPS_STORAGE_BUCKET" --key "clean/$id" --body "$work/file" >/dev/null
      rm -f "$work/file"
      files=$((files + 1))
    done <"$work/files"
    echo "Put back $files files."
    missing=$(($(wc -l <"$work/wanted") - files))
    # Better an install with a gap in it than none.
    [ "$missing" -eq 0 ] ||
      echo "WARNING: $missing files the database lists are not in this snapshot, and will not open." >&2
    ;;
  *)
    echo 'Usage: restore.sh database|files [<snapshot id>]' >&2
    exit 2
    ;;
esac

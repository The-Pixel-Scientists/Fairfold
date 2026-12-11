#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The timed restore drill for a Google Cloud install
# (docs/self-hosting/backup-and-restore.md). Cloud SQL's daily backups and
# point-in-time recovery are the backups there for v1.0 (ADR 0011, Aaron's
# decision of 11 December 2026), so the drill clones the cell's instance to
# a point in time, as a real recovery would, times how long until the clone
# is ready, checks the application database is on it, then deletes the
# clone. Nothing touches the live instance.
#
#   restore-drill.sh <project> <environment> <cell> [minutes ago, default 15]
#
# Run it as an operator with cloudsql.instances.clone, get, list and delete
# on the project. Each drill appends one line to restore-drills.log here.
# A clone costs as much as the instance while it runs, usually under an
# hour.

set -euo pipefail

project=${1:?Give the project id.}
environment=${2:?Give the environment, such as production.}
cell=${3:?Give the cell, such as uk.}
minutes=${4:-15}
source="tps-$environment-$cell-postgres"
clone="$source-drill-$(date -u +%Y%m%d%H%M)"
point=$(date -u -d "$minutes minutes ago" +%Y-%m-%dT%H:%M:%SZ)
gcloud=(gcloud --project "$project" --quiet)

cleanup() {
  if "${gcloud[@]}" sql instances describe "$clone" --format='value(name)' >/dev/null 2>&1; then
    echo "Deleting the clone $clone."
    "${gcloud[@]}" sql instances patch "$clone" --no-deletion-protection >/dev/null 2>&1 || true
    "${gcloud[@]}" sql instances delete "$clone" >/dev/null
  fi
}
trap cleanup EXIT

[ "$("${gcloud[@]}" sql instances describe "$source" \
  --format='value(settings.backupConfiguration.pointInTimeRecoveryEnabled)')" = True ] ||
  { echo "$source has no point-in-time recovery: apply the database root with backups on." >&2; exit 1; }

echo "Cloning $source as it was at $point into $clone."
started=$(date +%s)
"${gcloud[@]}" sql instances clone "$source" "$clone" --point-in-time "$point"
state=$("${gcloud[@]}" sql instances describe "$clone" --format='value(state)')
[ "$state" = RUNNABLE ] || { echo "The clone is $state, not RUNNABLE." >&2; exit 1; }
elapsed=$(($(date +%s) - started))

"${gcloud[@]}" sql databases list --instance "$clone" --format='value(name)' | grep -qx tps ||
  { echo "The clone has no tps database." >&2; exit 1; }
echo "The clone holds the tps database as it was at $point."

echo "Restore drill passed: the clone was ready in $((elapsed / 60)) minutes $((elapsed % 60)) seconds."
printf '%s %s %s %ss\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$source" "$point" "$elapsed" \
  >>"$(dirname "$0")/restore-drills.log"

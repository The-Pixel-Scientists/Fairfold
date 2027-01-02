#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Says what to do when a promotion stopped at the migrations (#1197). They
# refuse to start until the database roles match this release's roles script.
# The prepare job runs that script with the database's admin account, which
# the release pipeline may neither run nor change, so a person has to. The
# job's own log stays in Google Cloud, so this names the likeliest cause and
# how to check it. It prints nothing when something else stopped the run.
#
#   NAME=tps-staging-uk PROJECT=<project> REGION=europe-west1 API_IMAGE=<digest> \
#     .github/scripts/migrate-failed.sh <the last job run, as JSON>
set -euo pipefail

: "${NAME:?}" "${PROJECT:?}" "${REGION:?}" "${API_IMAGE:?}"
execution=${1:?Name the file that holds the last job run.}
[ -f "$execution" ] || exit 0
jq --exit-status --arg job "/jobs/$NAME-migrate/" \
  '(.name | contains($job)) and .succeededCount != .taskCount' "$execution" > /dev/null || exit 0

version=$(sed -n "s/^export const ROLES_SCRIPT_VERSION = '\([0-9]*\)';\$/\1/p" packages/db/scripts/roles.ts)
: "${version:?packages/db/scripts/roles.ts gives no ROLES_SCRIPT_VERSION.}"

note=$(
  cat << NOTE
### The migrations did not finish

No service was changed. This release needs roles script version $version. If the
log of \`$NAME-migrate\` says that a role
"was not set up by roles script version $version", run the script from this release,
signed in as the project's owner:

\`\`\`sh
gcloud run jobs update $NAME-prepare --project=$PROJECT --region=$REGION --image=$API_IMAGE
gcloud run jobs execute $NAME-prepare --project=$PROJECT --region=$REGION --wait
\`\`\`

Then re-run this run's failed jobs. If the log says something else, the roles are
not the cause.
NOTE
)
echo "$note"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$note" >> "$GITHUB_STEP_SUMMARY"; fi

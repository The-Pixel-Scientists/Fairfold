#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Pushes one image, trying three times. A registry can refuse a layer and take
# the same one a moment later: ghcr.io answered "unknown blob" to one image of
# v0.12.3 after taking the four before it, and the whole release stopped.
#
#   .github/scripts/push-image.sh ghcr.io/the-pixel-scientists/fairfold/api:v1.0.0
set -euo pipefail

image=${1:?Name the image to push.}
for attempt in 1 2 3; do
  if docker push --quiet "$image"; then exit 0; fi
  if [ "$attempt" -lt 3 ]; then
    echo "$image did not go up. Trying again." >&2
    sleep $((attempt * 15))
  fi
done
echo "$image did not go up in three tries." >&2
exit 1

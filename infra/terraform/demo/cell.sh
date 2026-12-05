#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The hosted demo cell (README.md): the managed cell's roots, applied in
# order from Cloud Shell, one step at a time, as the staging environment of
# the uk cell in the project TF_VAR_project names. Run from the repository's
# root:
#
#   bash infra/terraform/demo/cell.sh <step>
#
#   tools      install OpenTofu and enable the project's APIs
#   state      the state bucket (its own state stays in ~/tps-state)
#   release    the release registry and the release workflow's sign-in
#   network    the VPC, subnet, private services access and Cloud NAT
#   database   Cloud SQL, zonal, with you as its one operator
#   scanner    the ClamAV machine
#   address    the load balancer's address, and the sslip.io hosts from it
#   images     the digests of a release tag's images (TPS_DEMO_TAG, v0.2.0)
#   secrets    the services' secrets, filled with new random values and the
#              SMTP password, which it asks for
#   services   Cloud Run, then the prepare and migrate jobs
#   edge       the load balancer, its certificate and Cloud Armor
#   tenant     a funder: --slug, --name and --admin-email, as tenant:create
#   pause      between demos: stop the worker, the ClamAV machine and the
#              database, leaving the data, the address and the certificate
#   resume     start them again
#
# Values each step learns (the state bucket, the hosts, the image digests)
# are kept in ~/.tps-demo.env for the next; it holds no secret. Every value
# that is a secret goes straight to Secret Manager.
#
# The demo is lean (README.md): a shared-core zonal database with a week of
# backups and no point-in-time recovery, a Spot e2-small for ClamAV, and a
# worker of 512 MiB. Staging and production keep the roots' defaults.

set -euo pipefail

: "${TF_VAR_project:?Set TF_VAR_project to the project id.}"
export TF_VAR_environment=staging TF_VAR_cell=uk
export CLOUDSDK_CORE_PROJECT=$TF_VAR_project
NAME=tps-$TF_VAR_environment-$TF_VAR_cell
REGION=europe-west2
TOFU_VERSION=1.13.1
TOFU=$HOME/.local/bin/tofu
ROOTS=infra/terraform/gcp
REPOSITORY=The-Pixel-Scientists/Fairfold
MEMORY=$HOME/.tps-demo.env
# Google's front ends, which the load balancer's requests come from (edge root).
FRONT_ENDS=35.191.0.0/16,130.211.0.0/22

[ -f "$MEMORY" ] && . "$MEMORY"
remember() {
  printf 'export %s=%q\n' "$1" "$2" >>"$MEMORY"
  export "$1=$2"
}

init() {
  "$TOFU" -chdir="$ROOTS/$1" init -input=false -reconfigure \
    -backend-config="bucket=${TPS_STATE_BUCKET:?Run the state step first.}" \
    -backend-config="prefix=$TF_VAR_environment/$TF_VAR_cell/$1" >/dev/null
}
apply() {
  init "$1"
  "$TOFU" -chdir="$ROOTS/$1" apply "${@:2}"
}
output() {
  "$TOFU" -chdir="$ROOTS/$1" output -raw "$2"
}

services_inputs() {
  export TF_VAR_images="${TPS_DEMO_IMAGES:?Run the images step first.}"
  export TF_VAR_console_origin="https://${TPS_DEMO_CONSOLE_HOST:?Run the address step first.}"
  export TF_VAR_portal_origin="https://$TPS_DEMO_PORTAL_HOST"
  export TF_VAR_api_trust_proxy="$TPS_DEMO_ADDRESS,$FRONT_ENDS"
  export TF_VAR_clamd="${TPS_DEMO_CLAMD:?Run the scanner step first.}"
  export TF_VAR_worker_memory=512Mi
  export TF_VAR_smtp="${TPS_DEMO_SMTP:?Set TPS_DEMO_SMTP, such as { host = \"smtp-relay.brevo.com\", port = 587, tls = \"starttls\", user = \"<login>\", from = \"<address>\" }}"
}

step=${1:-}
case $step in
  tools)
    if [ "$("$TOFU" version 2>/dev/null | head -1)" != "OpenTofu v$TOFU_VERSION" ]; then
      work=$(mktemp -d)
      base="https://github.com/opentofu/opentofu/releases/download/v$TOFU_VERSION"
      curl -fsSL -o "$work/tofu.zip" "$base/tofu_${TOFU_VERSION}_linux_amd64.zip"
      curl -fsSL -o "$work/sums" "$base/tofu_${TOFU_VERSION}_SHA256SUMS"
      sum=$(grep " tofu_${TOFU_VERSION}_linux_amd64.zip\$" "$work/sums" | cut -d' ' -f1)
      echo "$sum  $work/tofu.zip" | sha256sum --check -
      mkdir -p "$(dirname "$TOFU")"
      unzip -oq "$work/tofu.zip" tofu -d "$(dirname "$TOFU")"
      rm -rf "$work"
    fi
    "$TOFU" version | head -1
    gcloud services enable cloudresourcemanager.googleapis.com serviceusage.googleapis.com \
      compute.googleapis.com servicenetworking.googleapis.com sqladmin.googleapis.com \
      dns.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
      artifactregistry.googleapis.com run.googleapis.com secretmanager.googleapis.com \
      storage.googleapis.com logging.googleapis.com monitoring.googleapis.com
    ;;
  state)
    mkdir -p "$HOME/tps-state"
    "$TOFU" -chdir="$ROOTS/state" init -input=false >/dev/null
    "$TOFU" -chdir="$ROOTS/state" apply -state="$HOME/tps-state/$TF_VAR_environment-$TF_VAR_cell.tfstate"
    remember TPS_STATE_BUCKET "$("$TOFU" -chdir="$ROOTS/state" output -state="$HOME/tps-state/$TF_VAR_environment-$TF_VAR_cell.tfstate" -raw bucket)"
    ;;
  release)
    TF_VAR_repository_id=$(curl -fsSL "https://api.github.com/repos/$REPOSITORY" | sed -n 's/^  "id": \([0-9]*\),$/\1/p' | head -1)
    export TF_VAR_repository_id
    apply release
    echo "GitHub variables for $REPOSITORY (Settings, Secrets and variables, Actions, Variables):"
    echo "  TPS_RELEASE_REGISTRY = $(output release registry)"
    echo "  TPS_WIF_PROVIDER     = $(output release workload_identity_provider)"
    echo "  TPS_PUBLISHER        = $(output release publisher)"
    echo "  TPS_DEPLOYER         = $(output release deployer)"
    echo "  TPS_GCP_PROJECT      = $TF_VAR_project"
    ;;
  network)
    apply network
    ;;
  database)
    TF_VAR_operators_group=$(gcloud config get-value account 2>/dev/null) \
      TF_VAR_operators_kind=user TF_VAR_availability_type=ZONAL TF_VAR_tier=db-g1-small \
      TF_VAR_retained_backups=7 TF_VAR_point_in_time_recovery=false apply database
    ;;
  scanner)
    TF_VAR_machine_type=e2-small TF_VAR_spot=true TF_VAR_low_memory=true apply scanner
    remember TPS_DEMO_CLAMD "$("$TOFU" -chdir="$ROOTS/scanner" output -json clamd | sed 's/"host":/host=/; s/"port":/port=/; s/,/, /')"
    ;;
  address)
    # Only the address, so the hosts can be named after it before the
    # certificate is made for them.
    TF_VAR_console_origin=https://console.invalid TF_VAR_portal_origin=https://portal.invalid \
      apply edge -target=google_compute_global_address.edge
    address=$(output edge address)
    remember TPS_DEMO_ADDRESS "$address"
    remember TPS_DEMO_CONSOLE_HOST "console.${address//./-}.sslip.io"
    remember TPS_DEMO_PORTAL_HOST "portal.${address//./-}.sslip.io"
    echo "Console: https://$TPS_DEMO_CONSOLE_HOST  Portal: https://$TPS_DEMO_PORTAL_HOST"
    ;;
  images)
    tag=${TPS_DEMO_TAG:-v0.2.0}
    registry="$REGION-docker.pkg.dev/$TF_VAR_project/$NAME-release"
    digest() {
      echo "$registry/$1@$(gcloud artifacts docker images describe "$registry/$1:$tag" --format='value(image_summary.digest)')"
    }
    remember TPS_DEMO_IMAGES "{ api = \"$(digest api)\", console = \"$(digest console)\", portal = \"$(digest portal)\" }"
    echo "$TPS_DEMO_IMAGES"
    ;;
  secrets)
    services_inputs
    apply services -target=google_secret_manager_secret.secret
    for secret in db-app-api-password db-app-auth-password db-app-worker-password db-app-queue-password \
      db-migrator-password db-backup-reader-password auth-secret request-limit-key subject-kek; do
      if gcloud secrets versions describe latest --secret="$NAME-$secret" >/dev/null 2>&1; then
        echo "$NAME-$secret already has a value; kept."
        continue
      fi
      head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' |
        gcloud secrets versions add "$NAME-$secret" --data-file=- >/dev/null
      echo "$NAME-$secret filled."
    done
    if ! gcloud secrets versions describe latest --secret="$NAME-smtp-password" >/dev/null 2>&1; then
      read -r -s -p "The SMTP relay's password: " smtp_password
      echo
      printf '%s' "$smtp_password" | gcloud secrets versions add "$NAME-smtp-password" --data-file=- >/dev/null
      unset smtp_password
    fi
    ;;
  services)
    services_inputs
    apply services
    gcloud run jobs execute "$NAME-prepare" --region="$REGION" --wait
    gcloud run jobs execute "$NAME-migrate" --region="$REGION" --wait
    ;;
  edge)
    TF_VAR_console_origin="https://${TPS_DEMO_CONSOLE_HOST:?Run the address step first.}" \
      TF_VAR_portal_origin="https://$TPS_DEMO_PORTAL_HOST" apply edge
    echo "The certificate takes up to an hour once the hosts resolve:"
    gcloud compute ssl-certificates list --global --format='table(name,managed.status,managed.domainStatus)'
    ;;
  tenant)
    shift
    # gcloud splits --args on commas.
    args=${1:?Give the tenant-create arguments.}
    shift
    for arg in "$@"; do args="$args,$arg"; done
    gcloud run jobs execute "$NAME-tenant-create" --region="$REGION" --wait --args="$args"
    ;;
  pause)
    services_inputs
    TF_VAR_worker_instances=0 apply services
    gcloud compute instances stop "$NAME-scanner" --zone="$REGION-a"
    gcloud sql instances patch "$NAME-postgres" --activation-policy=NEVER
    ;;
  resume)
    services_inputs
    gcloud sql instances patch "$NAME-postgres" --activation-policy=ALWAYS
    gcloud compute instances start "$NAME-scanner" --zone="$REGION-a"
    apply services
    ;;
  *)
    sed -n '4,40p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac

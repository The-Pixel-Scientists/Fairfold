#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The hosted demo cell (README.md): the managed cell's roots, applied in
# order from Cloud Shell, one step at a time, as the staging environment of
# the uk cell in the project TF_VAR_project names, in the roots' demo layout
# and in europe-west1 (TPS_DEMO_REGION), where Cloud Run maps domains. Run
# from the repository's root:
#
#   bash infra/terraform/demo/cell.sh <step>
#
#   tools       install OpenTofu and enable the project's APIs
#   state       the state bucket (its own state stays in ~/tps-state)
#   release     the release registry and the release workflow's sign-in
#   network     the VPC, subnet and private services access; NAT only while the
#               scanner is on
#   database    Cloud SQL db-f1-micro, zonal, no backups, you its operator
#   images      the digests of a release tag's images (TPS_DEMO_TAG, v0.2.0)
#   follow      after the release workflow promoted a tag to the demo, the
#               images it rolled out, so the next apply keeps them
#   secrets     the services' secrets, filled with new random values and the
#               SMTP password, which it asks for
#   services    console and portal on Cloud Run, then the prepare and migrate
#               jobs; still private. With TPS_DEMO_DOMAINS, such as
#               { console = "console.demo.example.org", portal = "grants.demo.example.org" },
#               on those names, and it prints the DNS records they need
#   open        let anyone with the addresses in; close shuts them again
#   costs       what is switched on that costs money, and what each switch costs
#   scanner     on: a virus scanner, so people can add files, about £16 a month;
#               off: takes it away again
#   console     when the console keeps an instance on, so nobody waits for it to
#               start: office-hours, about £30 a month; always, about £110;
#               off: only while somebody uses it, for pennies
#   tenant      a funder: --slug, --name and --admin-email, as tenant:create
#   mail-test   send one message through the relay: --to <address>
#   seed-image  build the demo seed image with Cloud Build (persona sign-in)
#   seed        fill the database from the demo seed image, once
#   wipe        empty the database: the demo seed's reset with personas,
#               otherwise drop it and run prepare and migrate again
#   pause       stop the database between demos, keeping its data
#   resume      start it again
#
# Values each step learns (the state bucket, the image digests) are kept in
# ~/.tps-demo.env for the next; it holds no secret. Every value that is a
# secret goes straight to Secret Manager.
#
# The demo layout (README.md): no load balancer, and no NAT or virus scanner
# until the scanner step turns them on; the API runs beside each web server
# and the worker beside the console's, on Cloud Run's own run.app addresses,
# scaling to zero; the smallest database, with no backups, since the demo
# holds only synthetic data and is wiped.
# Staging and production keep the roots' defaults.

set -euo pipefail

: "${TF_VAR_project:?Set TF_VAR_project to the project id.}"
export TF_VAR_environment=staging TF_VAR_cell=uk
export CLOUDSDK_CORE_PROJECT=$TF_VAR_project
NAME=tps-$TF_VAR_environment-$TF_VAR_cell
# The release registry stays in the cell's region (the release root); the
# demo runs in Belgium, where Cloud Run can map its own domains.
REGISTRY_REGION=europe-west2
TOFU_VERSION=1.13.1
TOFU=$HOME/.local/bin/tofu
ROOTS=infra/terraform/gcp
REPOSITORY=The-Pixel-Scientists/Fairfold
MEMORY=$HOME/.tps-demo.env

# A value exported before the script runs wins over a remembered one, so a
# new TPS_DEMO_SMTP or TPS_DEMO_DOMAINS takes effect. Later lines of the file
# win over earlier ones.
if [ -f "$MEMORY" ]; then
  exported=" $(compgen -e | tr '\n' ' ') "
  while IFS= read -r line; do
    name=${line#export }
    name=${name%%=*}
    [[ $exported == *" $name "* ]] || eval "$line"
  done <"$MEMORY"
  unset exported line name
fi
REGION=${TPS_DEMO_REGION:-europe-west1}
export TF_VAR_region=$REGION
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

# Which services keep an instance while nobody uses them. A request now and
# then is enough to keep one, though Cloud Run does not promise it. It is free
# for the portal, which is billed only while it answers, so an open demo
# always does it. The console is billed for as long as it runs, for the
# worker beside it, so that is a switch (the console step).
keep_running() {
  local awake='portal = "*/5 * * * *"'
  export TF_VAR_always_on='[]' TF_VAR_keep_awake='{}'
  [ "$TF_VAR_public" = true ] || return 0
  case ${TPS_DEMO_CONSOLE_ON:-off} in
    office-hours) awake+=', console = "*/5 8-17 * * 1-5"' ;;
    always) TF_VAR_always_on='["console"]' ;;
  esac
  TF_VAR_keep_awake="{ $awake }"
}

services_inputs() {
  export TF_VAR_demo=true
  export TF_VAR_images="${TPS_DEMO_IMAGES:?Run the images step first.}"
  # No scanner, so the demo says that it takes no files, unless the scanner
  # step turned one on.
  export TF_VAR_clamd="${TPS_DEMO_CLAMD:-null}"
  export TF_VAR_worker_memory=512Mi
  if [ -z "${TPS_DEMO_SMTP:-}" ]; then
    echo 'Set TPS_DEMO_SMTP, such as { host = "smtp-relay.brevo.com", port = 587, tls = "starttls", user = "<login>", from = "<address>" }' >&2
    exit 1
  fi
  export TF_VAR_smtp="$TPS_DEMO_SMTP"
  # The sanctions list's CSV link, for screening to have a list (README.md).
  export TF_VAR_sanctions_list_url="${TPS_DEMO_SANCTIONS_LIST_URL:-}"
  # The Scottish and Northern Irish charity registers, as a JSON object (README.md).
  export TF_VAR_charity_register_urls="${TPS_DEMO_CHARITY_REGISTER_URLS:-{\}}"
  export TF_VAR_public="${TPS_DEMO_PUBLIC:-false}"
  keep_running
  if [ -n "${TPS_DEMO_DOMAINS:-}" ]; then
    export TF_VAR_domains="$TPS_DEMO_DOMAINS"
  fi
  if [ -n "${TPS_DEMO_SEED_IMAGE:-}" ]; then
    export TF_VAR_personas=true TF_VAR_demo_seed_image="$TPS_DEMO_SEED_IMAGE"
    export TF_VAR_reset_schedule="${TPS_DEMO_RESET_SCHEDULE:-0 3 * * *}"
  fi
}

# The images the release workflow last rolled out, so an apply keeps them.
follow() {
  image() {
    gcloud run "$1" describe "$NAME-$2" --region="$REGION" --format=json |
      jq --exit-status --raw-output "$3"
  }
  local api console portal seed
  api=$(image services console '.spec.template.spec.containers[] | select(.name == "api") | .image')
  console=$(image services console '.spec.template.spec.containers[] | select(.name == "web") | .image')
  portal=$(image services portal '.spec.template.spec.containers[] | select(.name == "web") | .image')
  remember TPS_DEMO_IMAGES "{ api = \"$api\", console = \"$console\", portal = \"$portal\" }"
  if [ -n "${TPS_DEMO_SEED_IMAGE:-}" ]; then
    seed=$(image jobs demo-reset '.spec.template.spec.template.spec.containers[0].image')
    remember TPS_DEMO_SEED_IMAGE "$seed"
  fi
}

run_job() {
  gcloud run jobs execute "$NAME-$1" --region="$REGION" --wait "${@:2}"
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
      storage.googleapis.com logging.googleapis.com monitoring.googleapis.com \
      cloudscheduler.googleapis.com cloudbuild.googleapis.com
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
    # The release workflow's promote-demo job deploys from the demo environment.
    TF_VAR_deploy_environment=demo apply release
    echo "GitHub variables for $REPOSITORY (Settings, Secrets and variables, Actions, Variables):"
    echo "  TPS_RELEASE_REGISTRY = $(output release registry)"
    echo "  TPS_WIF_PROVIDER     = $(output release workload_identity_provider)"
    echo "  TPS_PUBLISHER        = $(output release publisher)"
    echo "  TPS_DEMO_PROMOTE     = true, once the services and seed steps have run"
    echo "and in the demo environment (Settings, Environments, demo):"
    echo "  TPS_DEPLOYER         = $(output release deployer)"
    echo "  TPS_GCP_PROJECT      = $TF_VAR_project"
    echo "  TPS_DEMO_REGION      = $REGION"
    echo "  TPS_DEMO_ADDRESSES   = the console's and portal's https origins, separated by a space"
    ;;
  network)
    # Every later step must use the same region: keep it.
    [ -n "${TPS_DEMO_REGION:-}" ] || remember TPS_DEMO_REGION "$REGION"
    # NAT is for the scanner alone, which fetches its signatures through it.
    TF_VAR_nat=$([ -n "${TPS_DEMO_CLAMD:-}" ] && echo true || echo false)
    export TF_VAR_nat
    apply network
    ;;
  database)
    # db-f1-micro allows 25 connections; the two APIs and the worker can
    # open more between them. v1.0.0's reset drops everything at once, which
    # takes more locks than the default allows 60 connections.
    TF_VAR_operators_group=$(gcloud config get-value account 2>/dev/null) \
      TF_VAR_operators_kind=user TF_VAR_availability_type=ZONAL TF_VAR_tier=db-f1-micro \
      TF_VAR_backups=false TF_VAR_max_connections=60 \
      TF_VAR_max_locks_per_transaction=512 apply database
    ;;
  images)
    tag=${TPS_DEMO_TAG:-v0.2.0}
    registry="$REGISTRY_REGION-docker.pkg.dev/$TF_VAR_project/$NAME-release"
    digest() {
      echo "$registry/$1@$(gcloud artifacts docker images describe "$registry/$1:$tag" --format='value(image_summary.digest)')"
    }
    remember TPS_DEMO_IMAGES "{ api = \"$(digest api)\", console = \"$(digest console)\", portal = \"$(digest portal)\" }"
    echo "$TPS_DEMO_IMAGES"
    ;;
  follow)
    follow
    echo "$TPS_DEMO_IMAGES"
    ;;
  secrets)
    services_inputs
    apply services -target=google_secret_manager_secret.secret
    for secret in db-app-api-password db-app-auth-password db-app-worker-password db-app-queue-password \
      db-migrator-password db-backup-reader-password auth-secret request-limit-key subject-kek \
      crm-preview-secret suppression-secret unsubscribe-secret forms-proof-key forms-hash-key \
      bank-details-secret connect-secret; do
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
    # The jobs first: the API starts only on a prepared, migrated database,
    # and with personas only on one the seed has marked.
    jobs=(-target=google_cloud_run_v2_job.prepare -target=google_cloud_run_v2_job.migrate)
    [ -n "${TPS_DEMO_SEED_IMAGE:-}" ] && jobs+=(-target=google_cloud_run_v2_job.demo_reset)
    apply services "${jobs[@]}"
    run_job prepare
    run_job migrate
    if [ -n "${TPS_DEMO_SEED_IMAGE:-}" ] && [ -z "${TPS_DEMO_SEEDED:-}" ]; then
      run_job demo-reset --args=seed
      remember TPS_DEMO_SEEDED 1
    fi
    apply services
    echo "Console: $(output services console_origin)  Portal: $(output services portal_origin)"
    if [ -n "${TPS_DEMO_DOMAINS:-}" ]; then
      echo "Add these records at the domain's DNS host; the certificates follow within an hour:"
      "$TOFU" -chdir="$ROOTS/services" output -json dns_records
    fi
    ;;
  open | close)
    services_inputs
    TF_VAR_public=$([ "$step" = open ] && echo true || echo false)
    export TF_VAR_public
    apply services
    remember TPS_DEMO_PUBLIC "$TF_VAR_public"
    ;;
  costs)
    echo "Virus scanner: $([ -n "${TPS_DEMO_CLAMD:-}" ] && echo 'on, about £16 a month' || echo 'off (scanner on: about £16 a month)')"
    case ${TPS_DEMO_CONSOLE_ON:-off} in
      office-hours) echo 'Console kept on: in office hours, about £30 a month' ;;
      always) echo 'Console kept on: always, about £110 a month' ;;
      *) echo 'Console kept on: no (console office-hours: about £30 a month; console always: about £110)' ;;
    esac
    echo 'Everything else, the database mostly: about £10 a month (README.md)'
    ;;
  scanner)
    # e2-small, which holds ClamAV's signatures once and no more. Spot costs
    # about £6 a month less, and Google may stop it for good at any time,
    # until this step runs again.
    export TF_VAR_machine_type=e2-small TF_VAR_low_memory=true
    export TF_VAR_spot="${TPS_DEMO_SCANNER_SPOT:-false}"
    case ${2:-} in
      on)
        follow
        TF_VAR_nat=true apply network
        apply scanner
        remember TPS_DEMO_CLAMD "$("$TOFU" -chdir="$ROOTS/scanner" output -json clamd)"
        services_inputs
        apply services
        echo 'The scanner is on. Files can be added in about five minutes, once it has its signatures.'
        ;;
      off)
        follow
        # The services first, so they never ask a scanner that has gone.
        TPS_DEMO_CLAMD='' services_inputs
        apply services
        apply scanner -destroy
        remember TPS_DEMO_CLAMD ''
        TF_VAR_nat=false apply network
        echo 'The scanner is off, and nothing of it is left to pay for.'
        ;;
      *)
        echo 'Say scanner on or scanner off.' >&2
        exit 2
        ;;
    esac
    ;;
  console)
    case ${2:-} in
      office-hours | always | off) ;;
      *)
        echo 'Say console office-hours, console always or console off.' >&2
        exit 2
        ;;
    esac
    if [ "${TPS_DEMO_PUBLIC:-false}" != true ]; then
      echo 'Run the open step first: a demo nobody can reach is not kept on.' >&2
      exit 1
    fi
    follow
    TPS_DEMO_CONSOLE_ON=$2
    services_inputs
    apply services
    remember TPS_DEMO_CONSOLE_ON "$2"
    ;;
  tenant)
    shift
    # gcloud splits --args on commas.
    args=${1:?Give the tenant-create arguments.}
    shift
    for arg in "$@"; do args="$args,$arg"; done
    gcloud run jobs execute "$NAME-tenant-create" --region="$REGION" --wait --args="$args"
    ;;
  mail-test)
    shift
    to=${2:-}
    [ "${1:-}" = "--to" ] && [ -n "$to" ] || { echo 'Give --to <address>.' >&2; exit 2; }
    gcloud run jobs execute "$NAME-mail-test" --region="$REGION" --wait --args="--to,$to"
    ;;
  seed-image)
    # The demo seed image (ADR 0005: never a release image), built from this
    # checkout by Cloud Build into its own repository.
    registry="$REGISTRY_REGION-docker.pkg.dev/$TF_VAR_project/$NAME-demo"
    gcloud artifacts repositories describe "$NAME-demo" --location="$REGISTRY_REGION" >/dev/null 2>&1 ||
      gcloud artifacts repositories create "$NAME-demo" --location="$REGISTRY_REGION" --repository-format=docker \
        --description="Demo seed images; never released."
    image="$registry/seed:$(git rev-parse --short HEAD)"
    config=$(mktemp)
    printf '%s\n' 'steps:' '- name: gcr.io/cloud-builders/docker' \
      "  args: [build, --file, infra/docker/demo.Dockerfile, --tag, '$image', .]" "images: ['$image']" >"$config"
    gcloud builds submit --region="$REGISTRY_REGION" --config="$config" .
    rm -f "$config"
    remember TPS_DEMO_SEED_IMAGE "$registry/seed@$(gcloud artifacts docker images describe "$image" --format='value(image_summary.digest)')"
    echo "Now run the services step, then seed."
    ;;
  seed)
    : "${TPS_DEMO_SEED_IMAGE:?Run the seed-image step, then services, first.}"
    run_job demo-reset --args=seed
    ;;
  wipe)
    if [ -n "${TPS_DEMO_SEED_IMAGE:-}" ]; then
      run_job demo-reset
    else
      # Refused while a service holds a connection: wait until nobody has
      # used the demo for 15 minutes, when its instances have stopped.
      gcloud sql databases delete tps --instance="$NAME-postgres" --quiet
      run_job prepare
      run_job migrate
      echo "Empty. Make the funders again with the tenant step."
    fi
    ;;
  pause)
    gcloud sql instances patch "$NAME-postgres" --activation-policy=NEVER
    ;;
  resume)
    gcloud sql instances patch "$NAME-postgres" --activation-policy=ALWAYS
    ;;
  *)
    sed -n '4,52p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac

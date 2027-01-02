# Services root

The cell's workloads on Cloud Run, the files bucket and the secrets they
mount, each with its own service account
([ADR 0015](../../../../docs/adr/0015-opentofu.md),
[ADR 0012](../../../../docs/adr/0012-hosting-targets-and-cells.md)).

| Workload        | Runs as                                                             | Database role                | Ingress                                           |
| --------------- | ------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------- |
| `api`           | Cloud Run service, API image                                        | `app_api` and `app_auth`     | The load balancer only                            |
| `console`       | Cloud Run service, web image                                        | None                         | The load balancer only                            |
| `portal`        | Cloud Run service, web image                                        | None                         | The load balancer only                            |
| `worker`        | Cloud Run worker pool, API image, one instance                      | `app_worker` and `app_queue` | None                                              |
| `migrate`       | Cloud Run job, API image                                            | `migrator`                   | None; an operator or the release pipeline runs it |
| `tenant-create` | Cloud Run job, API image, as `operator`                             | `app_worker`                 | None; an operator runs it                         |
| `mail-test`     | Cloud Run job, API image, as `operator`                             | `app_worker`                 | None; an operator runs it                         |
| `prepare`       | Cloud Run job, API image, as the database root's `db-admin` account | The admin role, by IAM       | None; an operator runs it                         |

The worker is a worker pool because it opens no port, and a Cloud Run
service must answer on one to start. Every workload sends all its traffic
through the cell's VPC and reaches Cloud SQL at its private address with
`TPS_DB_TLS=verify-full`. No service account holds a project-level role.

No one may invoke the services from this root, and they have no `run.app`
address, so applying it makes nothing reachable. The
[edge root](../edge/README.md) adds the load balancer, its Cloud Armor rules
and the public invoker binding it needs
([ADR 0030](../../../../docs/adr/0030-files-and-reverse-proxy.md)). The
API's request timeout is 150 seconds, as the proxy's.

The release pipeline's deployer, from the
[release root](../release/README.md), may change the image of `api`,
`console`, `portal`, `worker` and `migrate`, run `migrate`, and act as those
five service accounts. It holds nothing on `tenant-create`. So the release
root is applied before this one.

## Files

The apps speak S3 ([architecture rule 1](../../../../docs/ARCHITECTURE.md)),
so they reach the bucket through Cloud Storage's S3-compatible API,
path-style, at `https://storage.googleapis.com`. Each of ADR 0030's key
purposes is an HMAC key on its own service account, granted on this bucket
only and only under its prefixes, as the stack's SeaweedFS identities are:

| Key       | May                                                                                | Held by        |
| --------- | ---------------------------------------------------------------------------------- | -------------- |
| `write`   | Create objects under `clean/`; create, read and delete under `quarantine/`         | API and worker |
| `read`    | Read objects under `clean/`                                                        | API and worker |
| `scanner` | Read `clean/` and `withheld/`, create under `withheld/`                            | API and worker |
| `removal` | List, head and delete under `clean/` and `withheld/`, read the bucket's versioning | Worker         |

Code creates each key and writes its secret straight to Secret Manager; it is
never an output. It is held in this root's state, so the state bucket must
stay readable by operators alone. To rotate a key:

```sh
tofu -chdir=infra/terraform/gcp/services apply -replace='google_storage_hmac_key.files["write"]'
```

The bucket has no versioning and no soft delete: a delete removes the only
copy, and the sweep refuses to run on a versioned bucket (ADR 0030,
[ADR 0011](../../../../docs/adr/0011-backups-and-recovery.md)). The off-site
snapshot is the only second copy of a file.

## Before you apply

- The network and database roots are applied. The database root makes the
  `db-admin` account the `prepare` job runs as.
- The release root is applied, and the release images are in its repository.
- The scanner root is applied (its `clamd` output is `TF_VAR_clamd`), and an
  in-jurisdiction SMTP relay the cell can reach.

Inputs come from the environment, as for the other roots. The objects are
HCL, and no value here is a secret:

```sh
export TF_VAR_project=<project id> TF_VAR_environment=staging TF_VAR_cell=uk
export TF_VAR_images='{ api = "<registry>/api@sha256:<digest>", console = "<registry>/console@sha256:<digest>", portal = "<registry>/portal@sha256:<digest>" }'
export TF_VAR_console_origin=https://<console host> TF_VAR_portal_origin=https://<portal host>
export TF_VAR_api_trust_proxy=<the load balancer's addresses and Google's front-end ranges>
export TF_VAR_clamd='{ host = "<host>", port = 3310 }'
export TF_VAR_smtp='{ host = "<host>", port = 587, tls = "starttls", user = "<user>", from = "<address>" }'
```

Until the edge root exists, `TF_VAR_api_trust_proxy` is Google's front-end
ranges alone, `35.191.0.0/16,130.211.0.0/22`; once it is applied, use its
`api_trust_proxy` output and re-apply.

## Apply

The workloads cannot start until their secrets have values, so create the
secrets first, add the values, then apply the rest:

```sh
tofu -chdir=infra/terraform/gcp/services init \
  -backend-config="bucket=<state bucket>" \
  -backend-config="prefix=$TF_VAR_environment/$TF_VAR_cell/services"
tofu -chdir=infra/terraform/gcp/services apply -target=google_secret_manager_secret.secret
```

Add a version to each of these secrets, named
`tps-<environment>-<cell>-<name>`, from a file outside the repository:

| Secret                      | Setting it fills                     | Value                                                  |
| --------------------------- | ------------------------------------ | ------------------------------------------------------ |
| `db-app-api-password`       | `TPS_DB_APP_API_PASSWORD_FILE`       | The password the roles script set for `app_api`        |
| `db-app-auth-password`      | `TPS_DB_APP_AUTH_PASSWORD_FILE`      | The same, for `app_auth`                               |
| `db-app-worker-password`    | `TPS_DB_APP_WORKER_PASSWORD_FILE`    | The same, for `app_worker`                             |
| `db-app-queue-password`     | `TPS_DB_APP_QUEUE_PASSWORD_FILE`     | The same, for `app_queue`                              |
| `db-migrator-password`      | `TPS_DB_MIGRATOR_PASSWORD_FILE`      | The same, for `migrator`                               |
| `db-backup-reader-password` | `TPS_DB_BACKUP_READER_PASSWORD_FILE` | The same, for `backup_reader`                          |
| `auth-secret`               | `TPS_AUTH_SECRET_FILE`               | A new random secret, escrowed as ADR 0011 says         |
| `request-limit-key`         | `TPS_REQUEST_LIMIT_KEY_FILE`         | A new random key                                       |
| `subject-kek`               | `TPS_SUBJECT_KEK_FILE`               | A new random key, version 1, escrowed as ADR 0011 says |
| `crm-preview-secret`        | `TPS_CRM_PREVIEW_SECRET_FILE`        | A new random secret                                    |
| `suppression-secret`        | `TPS_SUPPRESSION_SECRET_FILE`        | A new random secret, escrowed as ADR 0011 says         |
| `unsubscribe-secret`        | `TPS_UNSUBSCRIBE_SECRET_FILE`        | A new random secret, escrowed as ADR 0011 says         |
| `forms-proof-key`           | `TPS_FORMS_PROOF_KEY_FILE`           | A new random key                                       |
| `forms-hash-key`            | `TPS_FORMS_HASH_KEY_FILE`            | A new random key, different from the proof key         |
| `bank-details-secret`       | `TPS_BANK_DETAILS_SECRET_FILE`       | A new random key, escrowed as ADR 0011 says            |
| `connect-secret`            | `TPS_CONNECT_SECRET_FILE`            | A new random key, escrowed as ADR 0011 says            |
| `smtp-password`             | `TPS_SMTP_PASSWORD_FILE`             | The relay's password                                   |

```sh
gcloud secrets versions add tps-staging-uk-auth-secret --data-file=<file>
```

In a demo cell the `demo-reset` job reads `bank-details-secret` as well, to
seal the invented bank details the demo seed gives its payees.

The six `db-*-password` secrets are new random values: the `prepare` job
sets each role's password from its secret. `db-ca` and the four `storage-*`
secrets are filled from code. Then apply the rest, run the roles script
inside the cell, and migrate:

```sh
tofu -chdir=infra/terraform/gcp/services apply
gcloud run jobs execute tps-staging-uk-prepare --region=europe-west2 --wait
gcloud run jobs execute tps-staging-uk-migrate --region=europe-west2 --wait
```

The `prepare` job logs in as the admin role with an access token it reads
from the metadata server as it starts, so the admin role has no password.
Run it again after changing any role's password secret, and at each upgrade,
on the new release's API image, before `migrate`: the migrations refuse a
database whose roles are from an older roles script.

Cloud Run sets `PORT` and variables starting `K_` or `CLOUD_RUN_` of its own.
None starts `TPS_`, and none is a proxy variable, which the API and worker
refuse ([ADR 0010](../../../../docs/adr/0010-authentication-security-rules.md)).

## Create a tenant

The `tenant-create` job runs `pnpm tenant:create`'s command
([ADR 0019](../../../../docs/adr/0019-tenant-addresses-public-pages-and-theming.md))
inside the cell, as `app_worker`, with the arguments you give it:

```sh
gcloud run jobs execute tps-staging-uk-tenant-create --region=europe-west2 --wait \
  --args='--slug,harbour-trust,--name,Harbour Trust,--admin-email,admin@example.org,--modules,grants'
```

`--modules` lists the tools to switch on; with none, every tool is off.
For more than one tool, whose list has commas, use the `^;^` form below:
`--args='^;^--slug;harbour-trust;--name;Harbour Trust;--admin-email;admin@example.org;--modules;grants,crm'`.

`--args` splits on commas; for a name with a comma, start the value with
`^;^` and separate with semicolons instead. The job is not retried, and the
command's output is in the execution's log. It takes the API image when this
root is applied, not at each promotion, so re-apply after copying a release's
digests into `TF_VAR_images`.

## Check the mail relay

The `mail-test` job sends one plain message through the cell's relay, with
the same settings the API and the invitations use. Run it after setting the
`smtp-password` secret and before inviting anyone:

```sh
gcloud run jobs execute tps-staging-uk-mail-test --region=europe-west2 --wait \
  --args='--to,you@example.org'
```

Its log says only whether the relay took the message and, if not, a failure
code such as `auth_failed`, never the relay's own words. The message should arrive
within a minute and not in junk.

## The demo layout

`demo = true` is for a staging project that holds only synthetic data
([the demo cell](../../demo/README.md)). There is no api service or worker
pool: the console and portal each run the API beside the web server, which
forwards `/api/` to it with `--front-end`, and the console runs the worker
too, all as the API's account. Each answers on its `run.app` address,
scales from zero to one instance, and sends only private traffic through
the VPC, so the network root runs without NAT (`nat = false`) unless there is
a scanner, which needs it. `clamd = null` runs with no scanner
(`TPS_SCANNER=off`, [ADR 0094](../../../../docs/adr/0094-running-with-no-virus-scanner.md)).
Each is billed only while it answers, so the worker has a processor only then
([ADR 0101](../../../../docs/adr/0101-a-demo-that-starts-quickly.md)).
`always_on` keeps an instance of the services it names at all times, and
`keep_awake` has Cloud Scheduler ask for something on a schedule, which mostly
does and is free; both are empty by default. The origins
and `api_trust_proxy` are worked out, not given. Nothing is public until
`public = true`. With `domains` the services are mapped to those names, and
the `dns_records` output lists what each needs; Cloud Run maps domains only
in some regions, so a demo that uses them sets `region`, such as
`europe-west1`, in every root of the cell.

`personas = true` sets `TPS_DEMO=1` on the API, for one-click sign-in as the
demo seed's people. With `demo_seed_image`, the `demo-reset` job runs that
image's reset as migrator, and with `reset_schedule` Cloud Scheduler runs it.

The release pipeline cannot promote into the demo layout; the demo script
applies each release with this root.

## Rolling back

- A service: send its traffic back to the previous revision,
  `gcloud run services update-traffic <service> --region=europe-west2 --to-revisions=<revision>=100`,
  then re-apply with the previous image digest so code and the service agree.
- The worker: re-apply with the previous image digest.
- A migration: run the migrate job as `pnpm db:rollback` runs, as the
  migrator, one migration at a time:
  `gcloud run jobs execute tps-staging-uk-migrate --region=europe-west2 --wait --args=node,packages/db/scripts/db.ts,down`.
- Anything else: re-apply the previous commit. The files bucket cannot be
  destroyed from code.

# The hosted demo cell

The managed cell's roots (`infra/terraform/gcp/`), applied as `staging` in
the `uk` cell of one Google Cloud project, for showing the product on
synthetic data. It runs the same signed release images, Cloud SQL, Cloud Run
and load balancer that staging will, with demo settings: a small zonal
database (see below), one person is its operator (a project outside an organisation has
no Cloud Identity groups), and the hosts are `sslip.io` names made from the
load balancer's address, so no DNS is needed. There is no off-site backup:
the backup and monitoring roots are not applied.

Everything in [the known gaps](../../../docs/demo/mvp1-known-gaps.md)
applies. Put no real personal data in it.

## What it costs

The demo is lean: nothing here is sized or duplicated for production. The
database is shared-core (`db-g1-small`), in one zone, with a week of daily
backups and no point-in-time recovery; ClamAV runs on a Spot e2-small, which
Google may stop at any time (the next `resume` or apply starts it again);
the worker has 512 MiB. The api, console and portal services scale to zero.

Estimates in pounds a month for `europe-west2`, before tax, from Google's
list prices in December 2026. Check them against the billing report after
the first week.

| What                                                        | Running | Paused  |
| ----------------------------------------------------------- | ------- | ------- |
| Cloud SQL, `db-g1-small`, zonal, 10 GB SSD, 7 daily backups | £29     | £3      |
| The worker pool, one instance of 1 vCPU and 512 MiB         | £23     | £0      |
| The ClamAV machine, Spot e2-small and its disk              | £6      | £2      |
| The load balancer's forwarding rule and Cloud Armor         | £20     | £20     |
| Cloud NAT and its address                                   | £4      | £3      |
| Cloud Run services, secrets, registry and logs              | £3      | £1      |
| **Total**                                                   | **£85** | **£29** |

`cell.sh pause` stops the worker, the ClamAV machine and the database
between demos, keeping the data, the address and the certificate;
`cell.sh resume` starts them again in a few minutes. `db-f1-micro` would save
about £18 more, but allows only 25 connections, which the API and worker can
reach together.

## Who does what

`cell.sh` runs each step from Cloud Shell, signed in as the project's owner.
Run them in this order, from a clone of the repository at the branch you
are deploying:

```sh
export TF_VAR_project=<project id>
bash infra/terraform/demo/cell.sh tools
bash infra/terraform/demo/cell.sh state
bash infra/terraform/demo/cell.sh release
```

Then, in the repository's settings on GitHub, the repository owner:

1. Adds the five variables `release` printed.
2. Makes the environment `release`, limited to tags `v*.*.*`, and the
   environment `staging`, with themselves as its required reviewer.
3. Pushes the release tag, `v0.2.0`. The release workflow builds, scans,
   signs and pushes the images. Its promote job waits for approval: reject
   it this first time, because the services do not exist yet.

Then, back in Cloud Shell:

```sh
bash infra/terraform/demo/cell.sh network
bash infra/terraform/demo/cell.sh database
bash infra/terraform/demo/cell.sh scanner
bash infra/terraform/demo/cell.sh address
bash infra/terraform/demo/cell.sh images
export TPS_DEMO_SMTP='{ host = "<relay>", port = 587, tls = "starttls", user = "<login>", from = "<address>" }'
bash infra/terraform/demo/cell.sh secrets
bash infra/terraform/demo/cell.sh services
bash infra/terraform/demo/cell.sh edge
```

The database step takes about 15 minutes. The certificate becomes active up
to an hour after the edge step. Then make the funders, each with an
administrator whose email you can read:

```sh
bash infra/terraform/demo/cell.sh tenant --slug northfield --name 'Northfield Community Trust' --admin-email <address>
```

Later releases need no step here, unless the release changes the roles
script: push the tag and approve the promote job, which migrates and rolls
out the new digests. The promote job runs `up` alone, and `up` refuses a
database whose roles are behind the image's roles script, so when a release
raises the roles script's version (`ROLES_SCRIPT_VERSION` in
`packages/db/scripts/roles.ts`; batch 19 takes it to 7), run `prepare` with
the new image first. After the tag's build, before approving its promotion:

```sh
TPS_DEMO_TAG=<tag> bash infra/terraform/demo/cell.sh images
bash infra/terraform/demo/cell.sh services
```

`services` applies the new digests, then runs `prepare` and `migrate`; the
promotion that follows changes nothing more.

## Taking it down

Destroy the edge root first: that takes the demo off the internet at once
and leaves the data. The database and the state bucket have deletion
protection, which a reviewed change must turn off before they can go.

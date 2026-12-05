# The hosted demo cell

The managed cell's roots (`infra/terraform/gcp/`), applied as `staging` in
the `uk` cell of one Google Cloud project, for showing the product on
synthetic data. It runs the same signed release images, Cloud SQL, Cloud Run
and load balancer that staging will, with three demo settings: the database
is zonal, one person is its operator (a project outside an organisation has
no Cloud Identity groups), and the hosts are `sslip.io` names made from the
load balancer's address, so no DNS is needed. There is no off-site backup:
the backup and monitoring roots are not applied.

Everything in [the known gaps](../../../docs/demo/mvp1-known-gaps.md)
applies. Put no real personal data in it.

## What it costs

Estimates in pounds a month for `europe-west2`, before tax, from Google's
list prices in December 2026. Check them against the billing report after
the first week.

| What                                                          | About    |
| ------------------------------------------------------------- | -------- |
| Cloud SQL, 1 vCPU and 3.75 GB, zonal, 10 GB SSD and backups   | £55      |
| The worker pool, one instance of 1 vCPU and 1 GiB, always on  | £40      |
| The ClamAV machine, e2-medium                                 | £25      |
| The load balancer's forwarding rule and Cloud Armor           | £20      |
| Cloud NAT, its address, Cloud Run services, secrets, registry | £10      |
| **Total**                                                     | **£150** |

The api, console and portal services scale to zero, so they cost little
until people use them. Scaling the worker pool to none and stopping the
ClamAV machine between demos saves about £65 a month.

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

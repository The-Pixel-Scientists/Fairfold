# ADR 0060: Self-hosting from public signed images with a Compose kit

- **Status:** proposed
- **Date:** 2026-12-11
- **Deciders:** Aaron Gardner

## Context

Aaron's definition of v1.0, on 11 December 2026: a funder can take a
release, host it themselves on their own domain, and it works. The Pixel
Scientists sell a one-off set-up or ongoing hosting on the client's domain;
`fairfold.org.uk` is only the shop front. V1-PLAN asks for a fresh install
from the docs in under an hour.

What existed: signed release images, but only in the managed service's
private Artifact Registry; a Helm chart that left "where the images come
from" open; the OpenTofu roots; the operator cli of
[ADR 0049](0049-operator-cli.md), which runs on the operator's machine with
Node.js and needs network access to the database; and `compose.stack.yaml`,
which builds from source and is a development stack. Its own comment
decided a separate self-hosted Compose file with no development services,
every setting required and every secret from a file.

Constraints:

- [ADR 0001](0001-monorepo-toolchain.md): images by digest; nothing runs a
  tag.
- [ADR 0005](0005-dev-topology.md) and [ADR 0010](0010-authentication-security-rules.md):
  secrets only as files, never in an argument, an environment value or a
  log; mail leaves encrypted.
- [Architecture rule 1](../ARCHITECTURE.md): no cloud specifics outside
  `infra/terraform/`.
- A self-hoster has Docker on a Linux server, not necessarily Node.js, and
  the bundled database is on a network the host cannot reach.

## Options considered

Where the images live:

1. **This repository's packages on GitHub Container Registry, public.** No
   account or credential for the publisher (`GITHUB_TOKEN` with
   `packages: write`), anyone may pull, and the package is linked to the
   source. Cloud Run cannot pull from it, so a Google Cloud install copies
   the digests into its own Artifact Registry unchanged.
2. **A public Artifact Registry repository.** Cloud Run pulls it directly,
   but every pull is egress billed to the project, and it ties the open
   source releases to one Google account.
3. **Docker Hub.** Pull limits for anonymous users, and another account.

How a single server runs it:

4. **A Compose file and a Bash script, `./fairfold`, that run every step in
   containers from the release images.** The host needs Docker, cosign and
   openssl only. The roles script, migrations and operator command run as
   one-off services of the API image (ADR 0049's option 2, which waited for
   this file).
5. **The cli of ADR 0049 on the host.** Needs Node.js 26 and pnpm on the
   server and a port to the database; and Compose's file secrets keep the
   host file's owner, which the images' user cannot read.

## Decision

Options 1 and 4.

- **Release.** A `vX.Y.Z` tag builds api, console, portal, backup and, new,
  edge (`infra/proxy/`), scans each before anything is pushed, pushes them
  to `ghcr.io/<owner>/<repository>/<image>`, signs each digest keyless and
  attests its SPDX and CycloneDX SBOMs. The same images go on to the
  managed service's registry, signed there too, only when the release
  root's three variables are set. The run lists the digests as
  `release-images.env`.
- **Verification is the install's first step.** `./fairfold pull` holds
  each digest to a signature from `release.yml` on exactly that tag, and to
  an attested SBOM, before writing it into `fairfold.env`. Every container
  then runs that digest. The repository is a setting, so a fork's releases
  verify against the fork's workflow.
- **Secrets.** `./fairfold install` makes each secret, one per file, mode
  600 in a 700 folder. `./fairfold` reads them into its own environment for
  Compose alone, which copies each into only the containers that list it,
  owned by the user that reads it, as `pnpm stack` does. No secret is in a
  file Compose reads, a container's environment, an argument or the output.
- **The client's domain and mail relay are settings**: two host names, the
  relay's host, port, TLS mode, sender and optional login. `none` is
  refused: mail leaves encrypted. A private authority's certificate is a
  setting too.
- **Certificates.** The proxy serves ACME HTTP-01 challenge tokens on port
  80 from a mounted folder (`infra/proxy/acme.conf`): a token's own path
  only, as plain text, `GET` only. `./fairfold certificate letsencrypt`
  runs certbot from a pinned image in webroot mode, as the operator's user.
- **The database connection** (added December 2026, issue #383).
  `./fairfold install` makes a self-signed certificate for PostgreSQL, ten
  years long, which is its own authority: every role connects with
  `verify-full` against that one file, and `pg_hba.conf` rejects a connection
  without TLS. An authority of our own to sign it was left out, because there
  is one server certificate and nothing else to sign, and its key would be one
  more secret to lose. An upgrade from a release without it lets plain
  connections in from the moment the database restarts with the certificate
  until the old containers are gone, and then never again.
- **The way out** (added December 2026, issue #383). `TPS_EGRESS_PROXY=on` puts
  the API, the worker, the operator commands, the backup job and freshclam
  behind one proxy with a list of hosts
  ([ADR 0010](0010-authentication-security-rules.md), "Outgoing proxy"). It is
  off by default: which services an organisation connects is its own choice,
  and a list the operator has to keep would turn each one into a support call.
- **Virus signatures** come from a separate `freshclam` container with a
  way out, into a volume that `clamd`, with none, reads.
- **First run** is the operator command of
  [ADR 0019](0019-tenant-addresses-public-pages-and-theming.md), with no
  seed and no personas; `./fairfold mail-test` checks the relay with the
  same client first.
- **Upgrades** back up first, verify and pin, migrate (one transaction, so
  a failure leaves the database and the running services as they were),
  then restart; the previous pins are kept for a code-only rollback. CI
  installs the last release tag's images, makes an organisation, then
  upgrades to the commit's images with the data kept.
- **Backups.** The bundled PostgreSQL has a true superuser, so the off-site
  job of [ADR 0011](0011-backups-and-recovery.md) runs unchanged as
  `backup_reader`, to the client's S3-compatible store with object lock.
  The job reaches a store without TLS only on loopback, so its container
  forwards a loopback port to SeaweedFS over the internal network, as the
  stack's mail forwarder does. It connects to PostgreSQL directly, with TLS.
  `./fairfold restore-drill` restores the newest snapshot into a throwaway
  PostgreSQL and times it, and `./fairfold restore` restores one for real,
  into a second database that changes names with the live one at the end. On Google
  Cloud, Cloud SQL's own backups and a timed point-in-time clone stand in
  for v1.0 (ADR 0011, decided 11 December 2026).

## Consequences

- Anyone can install a release and check its provenance, with no account
  of ours.
- Aaron makes each package public once, after the first tag that pushes it
  (GitHub sets new organisation packages private).
- The kit is Linux only. Windows servers are not a target; an operator on
  Windows runs it over SSH.
- The cli of ADR 0049 stays for installs against a managed database from an
  operator's machine. Both write the same secret file names.
- Not yet built: a backup CronJob in the Helm chart, a command to resend a
  first invitation that the relay refused, and the off-site copy for Cloud
  SQL. Each is an issue.
- `compose.stack.yaml` stays the development stack.

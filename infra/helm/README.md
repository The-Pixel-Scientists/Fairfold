# Helm chart

This chart installs Fairfold on any Kubernetes cluster that follows
the standard, from the same signed images CI builds. It runs with the same
guards as the Compose stack (`infra/compose/compose.stack.yaml`): secrets
reach each process as files, a migrate job runs before every install and
upgrade, every pod runs with the fewest privileges it needs, and network
policies stop the API and worker reaching anything but the services they
name.

Install one release per cell ([ADR 0012](../../docs/adr/0012-hosting-targets-and-cells.md)),
in a namespace of its own. The proxy and web images reach the API by the
name `api`, so the chart's object names are fixed and two releases cannot
share a namespace.

## What it installs

| Workload  | Image   | What it does                                                                                                                                                           |
| --------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migrate` | api     | A Job before every install and upgrade: the roles script, then the migrations. If it fails, the rollout stops                                                          |
| `api`     | api     | The API, on port 3000, reached only through the edge                                                                                                                   |
| `worker`  | api     | Background jobs. It opens no port, so it has no Service and no probe                                                                                                   |
| `console` | console | The staff console's web server                                                                                                                                         |
| `portal`  | portal  | The applicant portal's web server                                                                                                                                      |
| `edge`    | edge    | The reverse proxy from `infra/proxy/`: TLS, HSTS, compression, logs, rate limits and the one upload route ([ADR 0030](../../docs/adr/0030-files-and-reverse-proxy.md)) |

Four more are off until you turn them on: `embed`, the portal's image serving
forms on other websites while `hosts.embed` is set (below), the nightly `backup` CronJob and
its `restore-drill` CronJob (below), and the `first-run` Job, which makes
the first organisation ([Kubernetes](../../docs/self-hosting/kubernetes.md),
step 4).

Every pod runs as user and group 1000 with a read-only root file system, no
capabilities, no privilege escalation, the runtime's default seccomp profile
and no service account token. Each has a service account of its own with no
role bindings, and the restricted Pod Security profile accepts all of them.

The chart creates no Secret and bundles no database, storage, mail relay or
virus scanner.

## What you provide

- **Kubernetes 1.34 or later**, with a network plugin that enforces
  NetworkPolicy, ingress and egress. Without one, the policies below do
  nothing. Some plugins do not apply egress policy to the node a pod runs
  on, so keep the chart's pods off control-plane nodes, and on a
  single-node cluster do not rely on the policies alone. CI checks the
  chart against Kubernetes 1.34.
- **PostgreSQL 16 or later**, with TLS. The migrate job connects either as a
  true superuser or, on a managed service, as its admin role
  (`database.adminMode: managed`).
- **S3-compatible storage**, with one key pair for each purpose: write, read,
  scanner and removal ([ADR 0047](../../docs/adr/0047-file-uploads.md)).
  Limit each key to the prefixes it needs:

  | Key     | `clean/`           | `withheld/`        | `quarantine/`           |
  | ------- | ------------------ | ------------------ | ----------------------- |
  | write   | create             |                    | create, read and delete |
  | read    | read               |                    |                         |
  | scanner | read               | read and create    |                         |
  | removal | list, head, delete | list, head, delete |                         |

  `quarantine/` holds files of more than 10 MB until they are scanned
  ([ADR 0065](../../docs/adr/0065-larger-uploads.md)). A lifecycle rule that
  drops unfinished multipart uploads after three days is a sensible backstop.
  The bucket must not keep versions.

- **An SMTP relay** that offers STARTTLS or TLS.
- **clamd**, with ADR 0047's limits and a `MaxScanTime` of 110000. With a
  shorter one, a large Word or Excel file may be refused as "could not be
  checked".
- **The images**, by digest. Set the repository and `sha256:` digest of
  each; a tag alone is refused. The edge image is built from
  `infra/proxy/Dockerfile`.
- **A certificate** for the console and portal host names.

## Secrets

Create each Secret in the release's namespace before you install, and name
it in `values.yaml` under `secrets`. Each holds its value under the key
`value`, except `edgeTls` and `embedTls`, which are `kubernetes.io/tls` Secrets. The schema
refuses an install that leaves one out, except the optional ones below.

| Value                     | Mounted by                 | What it is                                                                                                |
| ------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------- |
| `databaseAdminPassword`   | migrate                    | The superuser's password, or the managed admin's. The restore drill also uses it for its throwaway server |
| `migratorPassword`        | migrate                    | The `migrator` role's password                                                                            |
| `appApiPassword`          | migrate, api               | The `app_api` role's password                                                                             |
| `appAuthPassword`         | migrate, api               | The `app_auth` role's password                                                                            |
| `appWorkerPassword`       | migrate, worker, first-run | The `app_worker` role's password                                                                          |
| `appQueuePassword`        | migrate, worker            | The `app_queue` role's password                                                                           |
| `backupReaderPassword`    | migrate, backup            | The `backup_reader` role's password                                                                       |
| `authSecret`              | api                        | Seals sessions and tokens; at least 32 random bytes. `authRotation` holds its later versions while you [change it](../../docs/runbooks/secret-rotation.md#rotate-the-auth-secret) |
| `requestLimitKey`         | api                        | Keys the request limit counters                                                                           |
| `subjectKek`              | api, worker                | Wraps each data subject's key; its version is `subjectKekVersion`                                         |
| `storageWriteSecretKey`   | api, worker                | The write key pair's secret                                                                               |
| `storageReadSecretKey`    | api, worker                | The read key pair's secret                                                                                |
| `storageScannerSecretKey` | api, worker                | The scanner key pair's secret                                                                             |
| `storageRemovalSecretKey` | worker                     | The removal key pair's secret                                                                             |
| `smtpPassword`            | api, worker, first-run     | Only with `smtp.user`, for a relay that needs a login                                                     |
| `smtpMailingPassword`     | api, worker, first-run     | Only with `smtp.mailingUser`, for a mailing relay with a login of its own                                 |
| `edgeTls`                 | edge                       | The certificate and key for the host names                                                                |
| `embedTls`                | edge                       | Only with `hosts.embed`, if that host has a certificate of its own                                        |

Each pod mounts only its own, as files under `/run/secrets`, readable by
group 1000 and no one else. A Secret per value means a node only ever holds
the secrets of the pods it runs. The database CA, and any extra CA for a
private mail relay, come from ConfigMaps, since a certificate is not secret.

The modules' features are optional. Each stays off while its Secrets are
left empty, and the API alone mounts them, except `suppressionSecret`,
`unsubscribeSecret`, `connectSecret`, `warehouseSecret` and the two register
keys, which the worker mounts too. Each
value is at least 32 random bytes, apart from the register keys, which come
from the registers; the API refuses to start with a shorter one.

| Value               | What it turns on                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `crmPreviewSecret`  | crm's merge preview and confirm, which it signs                                                                                             |
| `suppressionSecret` | Marketing email ([ADR 0033](../../docs/adr/0033-consent-and-communications.md)), with `unsubscribeSecret`, in the API and worker            |
| `unsubscribeSecret` | The unsubscribe link in marketing email, with `suppressionSecret`, in the API and the worker                                                |
| `formsProofKey`     | Public forms ([ADR 0036](../../docs/adr/0036-anonymous-public-submissions.md)), with `formsHashKey`, a different value                      |
| `formsHashKey`      | Public forms and the lookup by reference, with `formsProofKey`                                                                              |
| `bankDetailsSecret` | Payee bank details and the payment file in Payments ([ADR 0043](../../docs/adr/0043-payee-bank-details-and-payment-controls.md))            |
| `connectSecret`     | Integrations' signed webhooks ([ADR 0055](../../docs/adr/0055-integrations-as-built.md)), in the API and the worker                         |
| `warehouseSecret`   | Scheduled feeds to your own BigQuery or PostgreSQL ([ADR 0061](../../docs/adr/0061-warehouse-feeds.md)), in the API and worker              |
| `charityCommissionKey` | Charity Commission lookups in Due Diligence ([how to get a key](../../docs/self-hosting/install.md#charity-and-company-lookups)), in the API and the worker |
| `companiesHouseKey` | Companies House lookups in Due Diligence, in the same way                                                                                    |
| `mailLogSecret`     | Emails logged against records ([ADR 0062](../../docs/adr/0062-logged-email.md)) and replies by email, with `mailLog.domain` and `mailLog.authservId`, in the API |

`forms.proofDifficulty` (8 to 24) and `forms.noProofFallback` set public
forms' browser check. `openGrants.sources` names where the Funding Map's
[open grants data](../../docs/self-hosting/open-grants.md) comes from, and
lets the worker out to public addresses on 443. `publicLists` holds the addresses
of the UK Sanctions List and the Scottish and Northern Irish charity registers
([how to turn them on](../../docs/self-hosting/install.md#sanctions-screening)),
and lets the worker out in the same way.

## Values that differ between cells

- `hosts.console` and `hosts.portal`, and `edge.httpsPort` if browsers do
  not reach the edge on 443.
- `database`, `storage`, `smtp` and `clamd`: where each service is, and the
  network policy peer that reaches it.
- `hosts.embed`, if organisations may show forms on their own websites.
- `api.trustProxy`: the pod address ranges the edge runs in, and the embed
  server with it.
- `api.saml: true`, if organisations may add SAML sign-in providers. Read
  [SAML single sign-on](../../docs/self-hosting/install.md#saml-single-sign-on)
  first.
- `api.portalCss: false`, if organisations may not use
  [a stylesheet of their own on the portal](../../docs/self-hosting/portal-stylesheet.md#switch-it-off).
- `secrets`: the Secrets you made for this cell.

The images stay the same in every cell.

## Network policies

Every pod is denied all traffic in and out, then allowed only this:

| Pod     | In                            | Out                                                                  |
| ------- | ----------------------------- | -------------------------------------------------------------------- |
| migrate | nothing                       | DNS, PostgreSQL                                                      |
| api     | the edge (and embed), on 3000 | DNS, PostgreSQL, storage, SMTP, clamd, and HTTPS to public addresses |
| worker  | nothing                       | DNS, PostgreSQL, storage, SMTP, clamd                                |
| console | the edge, on 8080             | DNS                                                                  |
| portal  | the edge, on 8080             | DNS                                                                  |
| embed   | the edge, on 8080             | DNS, the API                                                         |
| edge    | anyone, on 8080 and 8443      | DNS, the API, the console, the portal and embed                      |

Public addresses leave out metadata, private, shared, loopback and reserved
ranges. For IPv6 they are global unicast addresses (`2000::/3`) only, less
Teredo (`2001::/32`), the documentation range (`2001:db8::/32`) and 6to4
(`2002::/16`), so IPv4-mapped, NAT64, unique local, link-local and loopback
addresses are left out. The API's outbound client checks every address too;
the policies are a second layer
([ADR 0010](../../docs/adr/0010-authentication-security-rules.md)).

While `connectSecret` is set, the worker may also reach public addresses
over HTTPS, to send webhooks
([ADR 0055](../../docs/adr/0055-integrations-as-built.md)). Without it the
worker has no way out to the internet, unless a register key is set, which
opens the same way for lookups. While `warehouseSecret` is set, the
worker may reach public addresses on 443 (BigQuery) and 5432 (PostgreSQL),
to send warehouse feeds
([ADR 0061](../../docs/adr/0061-warehouse-feeds.md)). A feed to a database
on a private network needs `TPS_WAREHOUSE_PRIVATE_NETWORK=1` and a policy of
your own; the chart does not open private ranges.

Some network plugins, kind's among them, do not apply egress policy to the
node a pod runs on. A pod may then reach its own node's kubelet, and on a
control-plane node the Kubernetes API server too, whatever its policy says.
Keep the chart's pods off control-plane nodes (their usual taint does
this). On a single-node cluster, such as a small k3s install, do not rely
on the policies alone: a firewall on the node must stop pods reaching it.

Each named service takes one of three peers:

```yaml
# Pods in this cluster.
networkPolicy: { namespace: databases, podLabels: { app: postgres }, port: 5432 }
# One address outside the cluster, such as a managed database in a private range.
networkPolicy: { cidr: 10.20.30.40/32, port: 5432 }
# Public addresses only, such as a hosted mail relay.
networkPolicy: { public: true, port: 587 }
```

An address must be a single one, `/32` or `/128`, so a value cannot open a
private range. The port is the one the server or pod listens on, not a
Service's port. A node-local DNS cache on a link-local address is not
reached; point `dns` at the cluster's DNS pods.

## The edge and the way in

The edge is the only way in, and the API believes the client address it
forwards, so it must see each client's own address: its rate limits count
per address. The options:

1. **Recommended: the edge as the entry point.** Set `edge.service.type` to
   `LoadBalancer` (or `NodePort` behind your own load balancer). The chart
   then sets `externalTrafficPolicy: Local`, so the edge sees each client's
   address, and the edge terminates TLS with your certificate. Add any
   annotations your load balancer needs under `edge.service.annotations`.
2. **An Ingress that passes TLS through to the edge.** This keeps the edge's
   TLS, but how to pass TLS through is particular to each ingress
   controller, and the edge then sees the controller's address, not the
   client's, unless the controller sends the PROXY protocol, which the edge
   does not accept yet.
3. **An Ingress that terminates TLS and re-encrypts to the edge.** The
   certificate then sits in two places, and the edge would have to trust the
   controller's forwarded address, a change to `infra/proxy/`.

The chart builds option 1 only.

## Forms on other websites

Set `hosts.embed` to a host name on a **different domain** from the other two,
such as `forms.example.net` beside `grants.example.org`, and organisations can
show their published forms on the websites they list
([ADR 0035](../../docs/adr/0035-embeds-and-custom-domains.md)). A browser keeps
that page apart from people's sign-ins only when its domain is its own, so the
chart refuses a host beside or under the others.

The chart then runs the portal's image once more, as `embed`, and tells the
edge and the API the host. The edge's certificate must name it, or put a
certificate for it alone in a Secret and name that in `secrets.embedTls`. The
embed server asks the API which websites each organisation allows, and passes
on the visitor's address, so `api.trustProxy` must cover its pods as well as
the edge's.

## Where the images come from

Each release tag publishes the images, edge included, to this repository's
public packages, `ghcr.io/the-pixel-scientists/fairfold/<image>`, signed
with cosign and carrying SPDX and CycloneDX SBOMs
(`.github/workflows/release.yml`,
[ADR 0060](../../docs/adr/0060-self-hosting-kit.md)). Verify each digest
before you put it in your values file, as
[docs/self-hosting/kubernetes.md](../../docs/self-hosting/kubernetes.md)
shows:

```sh
cosign verify ghcr.io/the-pixel-scientists/fairfold/<image>@<digest> \
  --certificate-identity https://github.com/The-Pixel-Scientists/Fairfold/.github/workflows/release.yml@refs/tags/<tag> \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## Install

```sh
helm install tps infra/helm --namespace <namespace> --values <your values file>
```

`helm upgrade` with the same values runs the migrate job again before it
changes anything. The migrate job's ServiceAccount and network policy are
hooks, so `helm uninstall` leaves them, and the Job, in the namespace.

The [hardening checklist](../../docs/self-hosting/hardening.md) and
[backups and restores](../../docs/self-hosting/backup-and-restore.md) cover
the rest.

## Nightly backup

With `backup.enabled`, the chart adds a CronJob that runs the off-site
backup job ([infra/backup](../backup/README.md),
[ADR 0011](../../docs/adr/0011-backups-and-recovery.md)) once a night in
UTC, never two runs at once, from the release's `backup` image. It connects
as `backup_reader` over verify-full TLS, so it needs a database where the
migrate job has a true superuser (`database.adminMode: superuser`): only a
superuser can give that role its exemption from row-level security. With a
managed database, use the provider's own backups.

It also needs:

- `images.backup`, by digest, like the other images;
- `storage.endpoint` over https, since the job sends credentials only over
  TLS;
- `backup.store`: an S3-compatible bucket over https with versioning and
  object lock, at another provider, and the network policy peer that
  reaches it, usually `{ public: true, port: 443 }`;
- `backup.keyId` and `backup.recipients`: the key version's id and a
  ConfigMap holding the `age` public keys, one per line;
- two Secrets, each one AWS CLI shared-credentials file under `value`:
  `secrets.backupStoreCredentials` for the backup bucket, and
  `secrets.backupSourceCredentials` with read access to the file store's
  `clean/` prefix.

The schema refuses `backup.enabled` while any of these is missing.
`backup.scratchSize` is the pod's scratch space, which must hold the
largest encrypted dump or file. Its own network policy lets it reach the
database, the file store and the backup store alone.

A store whose certificate comes from your own certificate authority needs
`storage.privateCa: true` or `backup.store.privateCa: true`, with that
authority in `extraCaCertificates`. The job's S3 client then trusts that
authority for that store alone (`TPS_STORAGE_CA_FILE` or
`TPS_BACKUP_STORE_CA_FILE`), since a bundle given to it replaces its own list.

## Restore drill

With `backup.drill.enabled` as well, the chart adds a `restore-drill`
CronJob, suspended unless `backup.drill.schedule` is set. Each run fetches
the newest complete snapshot, checks every file's hash against its
manifest, restores the dump and the key snapshot into a throwaway
PostgreSQL and counts the rows of every tenant table by organisation, as
`./fairfold restore-drill` does. The throwaway server is a sidecar in the
same pod, on loopback, with its data in an emptyDir of
`backup.drill.databaseSize`; an init container runs the roles script on it
first. Its network policy lets it reach the backup store alone.

It needs `images.postgres` (the official image by digest), a `backup` image
from the release after v0.10.0, and `secrets.drillIdentity`, a Secret
holding the private key under test. The schema refuses it otherwise, and
without `backup.enabled`. The drill's pod mounts the migrate job's database
passwords, which its roles script sets on the throwaway server, the backup
store's credentials and the identity.

## First organisation

With `firstRun.enabled`, the chart adds a `first-run` Job, as app_worker:
an init container sends a check to `firstRun.adminEmail` and the Job stops
if the relay refuses it; then the organisation `firstRun.slug` is created
with the tools in `firstRun.modules`, and its administrator invited. Its
network policy lets it reach the database and the mail relay alone. Turn it
off once it has run: a Job cannot be changed, and a slug is used once.

## Tests

`infra/helm/ci/test.sh` runs the CI job's steps: lint, render, schema
checks, kubeconform and Trivy, then an install and an upgrade on kind with
images from a local registry, checks of the secret mounts and network
policies from inside the pods, and the `first-run` Job against the CI mail
catcher. `infra/helm/ci/` also holds the kind
configuration, the CI values and the test-only services.

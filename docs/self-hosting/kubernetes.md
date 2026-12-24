# Install Fairfold on Kubernetes

The Helm chart in `infra/helm/` runs Fairfold on any standard cluster from
the same signed images as the Compose kit. It brings no database, storage,
mail relay or virus scanner: you point it at yours. The chart's own
[README](../../infra/helm/README.md) is the reference for every value,
Secret and network policy; this page is the order to do things in.

**Not yet rehearsed.** CI installs the chart on a small test cluster on every
change. Nobody has yet taken it from nothing to a working install by following
this page, as we have with Compose, so allow more time and tell us what you
trip over.

Choose this route if you already run Kubernetes and a managed PostgreSQL.
Otherwise [one server with Compose](install.md) is simpler.

Every command block says which shell it is for.

## What you need

- Kubernetes 1.34 or later, with a network plugin that enforces
  NetworkPolicy for ingress and egress.
- PostgreSQL 16 or later with TLS. To use the off-site backup job, the
  migrate job must run the roles script as a true superuser
  (`database.adminMode: superuser`); a managed service's admin role
  (`managed`) works for everything else.
- S3-compatible storage with four access keys (write, read, scanner,
  removal), clamd, and a mail relay with STARTTLS or TLS. The removal key
  must be able to list the bucket, read whether it keeps versions, and get
  and delete objects under `clean/` and `withheld/`. Without all four, the
  files of people you erase stay in the store.
- Helm 4 and cosign 3 or later on your machine (the version the releases
  are signed with), and a certificate for the
  two host names, as a `kubernetes.io/tls` Secret.

## 1. Verify the release's digests

Each release's run summary, and its `release-images.env` file, list the
digests. Check each before you use it.

Bash, on your machine:

```bash
version=v1.0.0
identity="https://github.com/The-Pixel-Scientists/Fairfold/.github/workflows/release.yml@refs/tags/$version"
for image in api console portal edge; do
  ref=ghcr.io/the-pixel-scientists/fairfold/$image:$version
  digest=$(docker buildx imagetools inspect "$ref" --format '{{json .Manifest}}' | jq -r .digest)
  cosign verify --certificate-identity "$identity" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com \
    "ghcr.io/the-pixel-scientists/fairfold/$image@$digest" > /dev/null && echo "$image $digest verified"
done
```

Put each digest in your values file under `images`, with the repository
`ghcr.io/the-pixel-scientists/fairfold/<image>`. The chart refuses a tag.
If your cluster can only pull from your own registry, copy each digest
there unchanged with `docker buildx imagetools create --tag <your
registry>/<image>:<version> <ghcr digest reference>`, which keeps the
digest, so the signature you checked still applies.

## 2. Make the Secrets and the values file

Make one Secret per value the chart's README lists, each with 32 random
bytes or the password it names, in the release's namespace.

Bash, on your machine (one example; repeat for each):

```bash
kubectl --namespace fairfold create secret generic tps-auth-secret \
  --from-literal=value="$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=')"
```

Copy `infra/helm/values.yaml`, fill in every empty value, and name your
Secrets under `secrets`. The client's domain is `hosts.console` and
`hosts.portal`; the mail relay is `smtp`. To let organisations show forms on
their own websites, set `hosts.embed` too, to a host on a **different domain**
from the other two, such as `forms.example.net`, and make sure the edge's
certificate names it
([why](install.md#forms-on-other-websites)). Keep a copy of
`authSecret`, `subjectKek`, `suppressionSecret`, `unsubscribeSecret`,
`bankDetailsSecret` and `connectSecret` in escrow: backups cannot be read
without them.

## 3. Install

Bash, on your machine:

```bash
helm install fairfold infra/helm --namespace fairfold --values my-values.yaml
```

The migrate job runs first; the rollout stops if it fails. Point both DNS
names at the edge Service's address.

## 4. First organisation

The chart's `first-run` Job does what `./fairfold first-run` does on the
Compose kit: it sends a check to the administrator's address first and
stops if the relay refuses it, then creates the organisation and sends the
administrator's invitation. Add this to your values file:

```yaml
firstRun:
  enabled: true
  slug: harbour-trust
  name: Harbour Trust
  adminEmail: alex@harbourtrust.org.uk
  modules: [grants]
```

Bash, with `kubectl` pointed at the cluster:

```bash
helm upgrade fairfold infra/helm --namespace fairfold --values my-values.yaml
kubectl wait --namespace fairfold --for=condition=complete job/first-run --timeout=10m
kubectl logs --namespace fairfold job/first-run --all-containers
```

The administrator signs in at `https://<console host>/harbour-trust` from
the invitation. Then set `firstRun.enabled: false` and run `helm upgrade`
again, which removes the Job. Leave it on and change a value, and the
upgrade fails: Kubernetes refuses a change to a Job that exists, and an
organisation's slug can be used once only. For a second organisation, turn
it on again with the new slug.

If the check mail does not arrive, nothing was created: fix `smtp` and run
`helm upgrade` again after deleting the failed Job
(`kubectl delete job first-run`). Set `firstRun.mailCheck: false` only when
you have checked the relay another way.

## 5. Backups

With your own PostgreSQL, where the migrate job has a true superuser, turn
on the chart's nightly backup. Make the backup keys and the bucket with
object lock as [Backups and restores](backup-and-restore.md) describes,
then the ConfigMap of public keys and the two credentials Secrets. Each
credentials file is in the AWS shared-credentials format:
`backup_store_credentials` holds the bucket's access key, and
`backup_source_credentials` the file store's read key pair
(`storage.accessKeyIds.read` and its secret).

Bash, with `kubectl` pointed at the cluster:

```bash
kubectl create configmap tps-backup-recipients --namespace <namespace> \
  --from-file=recipients.txt=backup-recipients.txt
kubectl create secret generic tps-backup-store-credentials --namespace <namespace> \
  --from-file=value=backup_store_credentials
kubectl create secret generic tps-backup-source-credentials --namespace <namespace> \
  --from-file=value=backup_source_credentials
```

Then, in your values file:

```yaml
images:
  backup: { repository: ghcr.io/the-pixel-scientists/fairfold/backup, digest: sha256:... }
backup:
  enabled: true
  schedule: '30 1 * * *'
  store:
    endpoint: https://s3.eu-central-003.backblazeb2.com
    region: eu-central-003
    bucket: harbour-trust-fairfold-backups
    networkPolicy: { public: true, port: 443 }
  keyId: backup-1
  recipients: { configMap: tps-backup-recipients, key: recipients.txt }
secrets:
  backupStoreCredentials: tps-backup-store-credentials
  backupSourceCredentials: tps-backup-source-credentials
```

Run it once by hand after `helm upgrade`, and read its one-line run record.

Bash, with `kubectl` pointed at the cluster:

```bash
kubectl create job --namespace <namespace> --from=cronjob/backup backup-first
kubectl wait --namespace <namespace> --for=condition=complete job/backup-first --timeout=2h
kubectl logs --namespace <namespace> job/backup-first
```

If the file store or the backup store has a certificate from your own
certificate authority, put that authority in `extraCaCertificates` and set
`storage.privateCa: true` or `backup.store.privateCa: true` for the store
that uses it. The backup job's S3 client then trusts that authority for
that store alone, and every public one as usual for the other.

With a managed database, use the provider's backups and point-in-time
restore instead. Either way, run the restore drill as
[Backups and restores](backup-and-restore.md) describes: on Kubernetes, the
chart's `restore-drill` CronJob does it in a pod of its own.

## Upgrade

Verify the new release's digests as in step 1, put them in your values file,
and run `helm upgrade` with it. The migrate job runs before anything
changes, and a failure stops the upgrade with the old pods serving. The
rules in [Upgrades](upgrade.md) apply: back up first, and read the release
notes.

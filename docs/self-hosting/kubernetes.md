# Install Fairfold on Kubernetes

The Helm chart in `infra/helm/` runs Fairfold on any standard cluster from
the same signed images as the Compose kit. It brings no database, storage,
mail relay or virus scanner: you point it at yours. The chart's own
[README](../../infra/helm/README.md) is the reference for every value,
Secret and network policy; this page is the order to do things in.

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
  removal), clamd, and a mail relay with STARTTLS or TLS.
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
`hosts.portal`; the mail relay is `smtp`. Keep a copy of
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

Run the operator command once, as a Job or with `kubectl run`, from the api
image, with the migrate job's database settings, the `app_worker`
password, `TPS_CONSOLE_ORIGIN` and the `TPS_SMTP_` settings. Check mail
first with `node apps/api/src/operator/mail-test.ts --to <you>`, then:

```bash
node apps/api/src/operator/create-tenant.ts --slug=harbour-trust \
  --name="Harbour Trust" --admin-email=alex@harbourtrust.org.uk --modules=grants
```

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

With a managed database, use the provider's backups and point-in-time
restore instead. Either way, run the restore drill as
[Backups and restores](backup-and-restore.md) describes.

## Upgrade

Verify the new release's digests as in step 1, put them in your values file,
and run `helm upgrade` with it. The migrate job runs before anything
changes, and a failure stops the upgrade with the old pods serving. The
rules in [Upgrades](upgrade.md) apply: back up first, and read the release
notes.

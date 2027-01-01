# Install Fairfold on Google Cloud

The OpenTofu roots in `infra/terraform/gcp/` build a cell on Cloud Run and
Cloud SQL in a Google Cloud project of your own, on your own domain: a
private network, PostgreSQL with high availability and backups, the
workloads, an external load balancer with Cloud Armor, alerts, and the
files bucket. [infra/terraform/README.md](../../infra/terraform/README.md)
and each root's README are the reference; this page is the order for a
client's own project.

Every command block says which shell it is for. Everything here needs the
client's Google Cloud account: whoever holds it runs these commands.

## What you need

- A Google Cloud project with billing, and an organisation policy that
  allows Cloud Run, Cloud SQL and Artifact Registry in your region.
- OpenTofu 1.13.1, `gcloud` signed in as a project owner
  (`gcloud auth application-default login`), Docker with buildx, and cosign.
- A Google group for the operators who run the roles script.
- Your two host names, and a mail relay the cell can reach with STARTTLS or
  TLS.

## 1. Copy the signed images into your project

Cloud Run pulls from Artifact Registry, so copy each verified digest there
unchanged. Apply the state root, then the release root, which makes the
registry ([its README](../../infra/terraform/gcp/release/README.md)). The
release root's GitHub federation is for the project's own release pipeline;
a client's cell can leave the workflow variables unset.

Bash, on your machine:

```bash
version=v1.2.3
registry=<region>-docker.pkg.dev/<project>/<repository>
identity="https://github.com/The-Pixel-Scientists/Fairfold/.github/workflows/release.yml@refs/tags/$version"
gcloud auth configure-docker "${registry%%/*}"
for image in api console portal backup; do
  digest=$(docker buildx imagetools inspect "ghcr.io/the-pixel-scientists/fairfold/$image:$version" \
    --format '{{json .Manifest}}' | jq -r .digest)
  source="ghcr.io/the-pixel-scientists/fairfold/$image@$digest"
  cosign verify --certificate-identity "$identity" \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com "$source" > /dev/null
  docker buildx imagetools create --tag "$registry/$image:$version" "$source"
  echo "$image $registry/$image@$digest"
done
```

`imagetools create` with one source copies the image byte for byte, so each
digest in your registry is the one you verified.

## 2. Apply the roots

In the order [infra/terraform/README.md](../../infra/terraform/README.md)
gives: network, database, scanner, services, edge, monitoring. Your domain
and mail relay are inputs to the services root:

```bash
export TF_VAR_console_origin=https://grants.example.org TF_VAR_portal_origin=https://apply.example.org
export TF_VAR_smtp='{ host = "smtp.example.org", port = 587, tls = "starttls", user = "grants@example.org", from = "grants@example.org" }'
export TF_VAR_images='{ api = "<registry>/api@sha256:...", console = "<registry>/console@sha256:...", portal = "<registry>/portal@sha256:..." }'
```

Fill the secrets as the [services root](../../infra/terraform/gcp/services/README.md)
says, run the `prepare` and `migrate` jobs, then point your two DNS names at
the edge root's address.

Skip the backup root: on Cloud SQL, the database root's daily backups and
point-in-time recovery are the backups for v1.0. Keep
`TPS_DB_BACKUPS=off` as the services root sets it for a managed database.

## 3. First organisation

Run the `tenant-create` job as the services root's README shows, with your
organisation's slug, name, administrator and tools. Name every tool you
want with `--modules`: with none, every tool is off.

Bash, with `gcloud` signed in:

```bash
gcloud run jobs execute tps-<environment>-<cell>-tenant-create --region=<region> --wait \
  --args='^;^--slug;harbour-trust;--name;Harbour Trust;--admin-email;alex@harbourtrust.org.uk;--modules;grants'
```

The organisation is made before its administrator's invitation is sent,
and a first invitation cannot be sent again yet, so check the relay first:
send yourself a message from the relay with the same login and sender, and
read the job's log afterwards for the invitation.

## 4. Restore drill

Bash, with `gcloud` signed in:

```bash
infra/terraform/gcp/database/restore-drill.sh <project> <environment> <cell>
```

It clones the database to a point 15 minutes ago, times it, checks it and
deletes the clone. Run it now and after each upgrade.

## Upgrade

Copy and verify the new release's digests as in step 1, set
`TF_VAR_images` to them, run the `prepare` job and then the `migrate` job on
the new api image, then apply the services root. Back up first by noting the
time: point-in-time recovery can return to any second of the last 7 days. The
rules in [Upgrades](upgrade.md) apply.

Bash, with `gcloud` signed in:

```bash
for job in prepare migrate; do
  gcloud run jobs update tps-<environment>-<cell>-$job --region=<region> --image=<registry>/api@sha256:... &&
    gcloud run jobs execute tps-<environment>-<cell>-$job --region=<region> --wait || break
done
```

Run `prepare` at every upgrade, and first. It sets up the database roles the
release needs, and running it again does no harm. Without it, a release that
changes the roles, as v1.2.3 does, stops at `migrate` and changes nothing.

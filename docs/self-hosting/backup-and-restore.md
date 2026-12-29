# Backups and restores

Fairfold holds applications, decisions and personal data, so an install
needs backups before anyone enters real data, and a restore you have timed.
What that looks like depends on where it runs:

| Where it runs                     | Backups                                                                       | Restore drill                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| One server with Compose           | The off-site backup job, nightly, to an S3-compatible bucket with object lock | `./fairfold restore-drill`                                                                  |
| Kubernetes with your own database | The same job, as the chart's nightly CronJob (`backup.enabled`)               | The chart's `restore-drill` CronJob (`backup.drill.enabled`), run by hand or on a timetable |
| Google Cloud                      | Cloud SQL's 35 daily backups and 7 days of point-in-time recovery             | `infra/terraform/gcp/database/restore-drill.sh`                                             |

On Google Cloud, Cloud SQL cannot give the backup job's role the exemption
from row-level security it needs, so for v1.0 Cloud SQL's own backups are
the backups there ([ADR 0011](../adr/0011-backups-and-recovery.md)). An
off-site copy for Cloud SQL follows after v1.0.

## How the off-site job works

The job (`infra/backup/`, [ADR 0011](../adr/0011-backups-and-recovery.md))
writes one complete snapshot a night: the whole database, every uploaded
file the last snapshot did not hold, and a manifest. Everything is
encrypted on the server, before it leaves, to public keys whose private
halves never touch the server, so neither the server nor the backup
provider can read a backup. The bucket's object lock keeps each snapshot
for 35 days, the first of each month for 12 months and 1 January's for 7
years, and nobody, you included, can delete one early. So a break-in to the
server cannot destroy your backups.

Subject keys, which unlock each person's protected data, go in a separate
key snapshot kept for 35 days only. A person you erase stays unreadable in
every older backup once that key snapshot expires.

## Set up backups on the Compose kit

### 1. Make the backup keys, away from the server

On a machine that is not the server (your laptop will do), install
[age](https://age-encryption.org) and make two key pairs, one for each
person or place that keeps a copy.

On Windows, `winget install FiloSottile.age` installs it; open a new Git
Bash window afterwards.

Bash, on that machine (Git Bash on Windows works):

```bash
age-keygen -o fairfold-backup-key-1.txt
age-keygen -o fairfold-backup-key-2.txt
grep -h 'public key' fairfold-backup-key-*.txt | cut -d ' ' -f 4
```

Keep each `.txt` file, which holds a private key, in escrow: two places,
away from the server and the backup provider, such as two password
managers or two encrypted USB keys in different buildings. Keep every key
for 7 years after its last backup expires. Without them, no backup can be
read.

On the server, put the two public keys it prints, the `age1...` values,
one per line, in `backup-recipients.txt` beside `./fairfold`.

### 2. Make a bucket with object lock

At a provider other than your server's, make a bucket with **versioning and
object lock** turned on when the bucket is made. Most S3-compatible
providers offer it, among them Backblaze B2, Wasabi, Scaleway, OVHcloud and
Amazon S3. Make an access key limited to that bucket that can put, get,
list and set retention on objects, and read the bucket's versioning and
object lock. It does not need to delete.

In `fairfold.env`:

```bash
TPS_BACKUP_STORE_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
TPS_BACKUP_STORE_REGION=eu-central-003
TPS_BACKUP_STORE_BUCKET=harbour-trust-fairfold-backups
TPS_BACKUP_KEY_ID=backup-1
```

The access key goes in `secrets/backup_store_credentials`, in the AWS
shared-credentials format.

Bash, on the server:

```bash
read -r -p 'Access key id: ' id && read -rs -p 'Secret key: ' key && echo
printf '[default]\naws_access_key_id = %s\naws_secret_access_key = %s\n' "$id" "$key" > secrets/backup_store_credentials
unset id key && chmod 600 secrets/backup_store_credentials
```

If the store has a certificate from a private certificate authority, such
as an object store on your own network, set `TPS_BACKUP_STORE_CA_FILE` in
`fairfold.env` to that authority's certificate (a PEM file). The backup job
and the restore drill then trust it for the backup store alone.

**Test with a bucket you can throw away first.** A compliance-mode lock
cannot be shortened by anyone: an object written on 1 January is kept, and
charged, for 7 years.

Backups are kept for 35 days, the 1st of each month for 12 months, and
1 January for 7 years. To keep 35 days and nothing longer, set
`TPS_BACKUP_TIERS=daily` in `fairfold.env` before the first backup: it
cannot shorten a lock already set.

### 3. Run it, then nightly

Bash, on the server:

```bash
./fairfold backup
```

It prints one line, the run record, and ends with a non-zero code unless the
snapshot is complete. It refuses to start, writing nothing, if the bucket
has no object lock. A second run on the same day in UTC does nothing, so
the nightly job keeps one snapshot a day. Before a risky change, take
another anyway with `./fairfold backup --now`; `upgrade` does this itself.

Then run it every night from cron.

Bash, on the server (`crontab -e`, one line):

```bash
30 1 * * * cd /opt/fairfold/release/infra/compose/selfhost && ./fairfold backup >> /opt/fairfold/backup.log 2>&1
```

Watch for failures: an alert on the log, or your monitoring checking the
newest object under `runs/` in the bucket is under 26 hours old.

## The restore drill

A backup you have not restored is a hope. Run the drill after setting up
backups, after every upgrade, and at least every three months, and keep the
times: they are your recovery time.

### On the Compose kit

You need one of the private keys from escrow, on the server, for the length
of the drill only.

Bash, on the server:

```bash
install -m 600 /dev/null /tmp/backup-key.txt && nano /tmp/backup-key.txt   # paste one private key
./fairfold restore-drill --identity /tmp/backup-key.txt
shred -u /tmp/backup-key.txt
```

The drill starts a throwaway PostgreSQL with its data in memory, fetches the
newest snapshot, decrypts it, checks every uploaded file against its hash,
restores the database and the key snapshot, and counts every table's rows by
organisation. It never touches the live database or files, and removes the
throwaway database when it ends. It prints how long it took and adds a line
to `restore-drills.log`. The throwaway database holds up to 16 GB in
memory by default; for a larger database, set `TPS_DRILL_DATABASE_SIZE` in
`fairfold.env` and make sure the server has the memory.

### On Kubernetes

Turn on the chart's drill with `backup.drill.enabled: true`, `images.postgres`
(the official PostgreSQL image by digest, at your live database's major
version or later) and `secrets.drillIdentity`, a Secret holding one private
key from escrow under `value`. It needs a `backup` image from the release
after v0.10.0, which carries the drill's script.

Bash, with `kubectl` pointed at the cluster:

```bash
kubectl create secret generic tps-drill-identity --namespace <namespace> \
  --from-file=value=/tmp/backup-key.txt && shred -u /tmp/backup-key.txt
helm upgrade fairfold infra/helm --namespace <namespace> --values my-values.yaml
kubectl create job --namespace <namespace> --from=cronjob/restore-drill restore-drill-1
kubectl wait --namespace <namespace> --for=condition=complete job/restore-drill-1 --timeout=2h
kubectl logs --namespace <namespace> job/restore-drill-1 --container drill
```

The drill's pod runs its own throwaway PostgreSQL beside it, on loopback,
with its data in a scratch volume (`backup.drill.databaseSize`, 16 GiB by
default) that goes with the pod. It sets up the roles, then does what the
Compose kit's drill does and prints the same lines. Its network policy lets
it reach the backup store alone, never the live database or file store. The
CronJob is suspended, so it runs only when you start it, unless you set
`backup.drill.schedule` (such as `'0 4 1 * *'` for the first of each month).
Time it from `kubectl get job restore-drill-1` (its start and completion
times), and delete the identity Secret afterwards if your escrow rules do
not allow a private key to stay in the cluster.

### On Google Cloud

Bash, with `gcloud` signed in as an operator:

```bash
infra/terraform/gcp/database/restore-drill.sh <project> production uk 15
```

This clones the Cloud SQL instance to a point 15 minutes ago, as a real
recovery would, times how long the clone takes to be ready, checks the
`tps` database is on it, and deletes the clone. It costs about an hour of
a second instance.

## Restore for real

### On the Compose kit

One command restores the newest backup, database and files, onto the server
that lost them or onto a new one. The services are stopped while it runs, so
expect to be down for about as long as the restore drill took, plus the time
to download the uploaded files.

**On a new server,** first install Docker and the kit as
[Install](install.md) steps 1 and 2 describe, at the release the backup came
from or later. Then, in place of the files `install` made, copy back from
escrow the whole `secrets/` folder, `fairfold.env` and `backup-recipients.txt`,
pull the images with `./fairfold pull --version vX.Y.Z`, and make the
certificate again. A backup cannot be read without the secrets it A backup cannot be read without the secrets it was made
with, and the command checks they match before it goes any further.

If your mail relay lets the server in by its IP address, ask for the new
address to be added before you restore, or no email will go out. Once the
restore is done, `./fairfold mail-test --to you@example.org` shows whether it
works.

Bash, on the server:

```bash
install -m 600 /dev/null /tmp/backup-key.txt && nano /tmp/backup-key.txt   # paste one private key
./fairfold restore --identity /tmp/backup-key.txt
shred -u /tmp/backup-key.txt
```

| Option | When to add it |
| --- | --- |
| `--snapshot <id>` | To restore an older backup. Its id is the `runId` in the line that backup printed, such as `20270104T013000Z-1a2b3c4d`. |
| `--replace` | The install still holds organisations, and you want the backup in their place. |
| `--without-newer-erasures` | The old database is too damaged to read. Anyone erased since the backup comes back, so erase them again by hand. |

What it does:

1. Stops the services and loads the backup into a second database beside the
   live one.
2. Cancels every job the backup caught waiting, so no email goes out twice.
3. Erases again everyone who had been erased, in every tool. That includes
   people erased since the backup, where the old database can still be read.
4. Puts back the uploaded files, each checked against its hash, except those of
   anyone erased.
5. Swaps the two databases, starts the services, and adds a line to
   `restores.log`.

The live database is not touched until step 5. If the command stops before
then it says so: run it again, or go back to the live database with
`./fairfold up`.

Afterwards, sign in, open an application and one of its files, and work
through [Accept the restore](../runbooks/restore.md#accept-the-restore).
Anything done since the backup was taken is gone: tell people from what time,
and ask staff to send again any decision email that had not gone out.

**Delete the old database within 35 days.** After `--replace` it is kept under
the name the command prints, in case you need to look something up. It still
holds the keys of anyone you erase from now on.

Bash, on the server, with the name it printed:

```bash
./fairfold compose exec postgres dropdb --username=postgres tps_before_20270104t093000
```

### On Kubernetes, or without the kit

There is no single command. The [restore runbook](../runbooks/restore.md#restore-from-the-off-site-snapshot)
gives the same steps with the commands the kit runs, for a PostgreSQL server
whose superuser you hold. Stop the API and worker first.

### On Google Cloud

Restore to a point in time, into a new instance, and then point the services
at it, as the [restore runbook](../runbooks/restore.md#restore-to-a-point-in-time)
describes. Before you do, set restore mode and run
`node apps/api/src/operator/erase-again.ts` in the API image with the worker's
database settings, or everyone erased since that point comes back.

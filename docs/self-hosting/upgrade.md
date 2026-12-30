# Upgrade to a new release

Each release is a tag, `vX.Y.Z`, with signed images and release notes. This
page covers the Compose kit; on Kubernetes and Google Cloud the same rules
hold, and the steps are in [Kubernetes](kubernetes.md#upgrade) and
[Google Cloud](google-cloud.md#upgrade).

## What a release promises

- **Versions.** Until 1.0, a minor release (`0.4.0` to `0.5.0`) can change
  settings; after 1.0, only a major one can. A patch release never does.
  The release notes list every new or changed setting under **Upgrade
  notes**.
- **Migrations run forward, once.** Every upgrade runs the new release's
  migrations before anything restarts. They are written to be expand-only
  where they can be: a column or table the old code still reads is removed
  in a later release, not the one that stops using it. Where a release
  cannot keep that promise, its notes say **No code-only rollback**.
- **Skip releases freely within a major version.** Going from `1.0.2` to
  `1.3.0` runs every migration in between, in order. CI checks every change
  by installing the last release and upgrading it.
- **Downgrades are restores.** An older release refuses a database that has
  run a migration it does not hold. To go back past a migration, restore
  the backup taken before the upgrade.

## Before you upgrade

1. Read the release notes from your version to the new one, for **Upgrade
   notes** and **No code-only rollback**.
2. Check the last backup and restore drill passed:
   `tail -n 3 restore-drills.log`.
3. Pick a quiet time. A Compose upgrade restarts each service in turn;
   people see the site go away for under a minute while the API restarts,
   longer if a migration is large.

## Upgrade

Fetch the new kit, carry over your files, and run the upgrade.

Bash, on the server:

```bash
cd /opt/fairfold
git clone --depth 1 --branch v1.2.0 https://github.com/The-Pixel-Scientists/Fairfold.git release-v1.2.0
old=release/infra/compose/selfhost new=release-v1.2.0/infra/compose/selfhost
cp -a "$old/fairfold.env" "$old/secrets" "$old/certs" "$old/acme" "$new/"
for kept in letsencrypt backup-recipients.txt restore-drills.log; do
  if [ -e "$old/$kept" ]; then cp -a "$old/$kept" "$new/"; fi
done
cd "$new"
./fairfold install
./fairfold upgrade --version v1.2.0
```

`install` makes only a secret the new release adds and the folder does not
hold yet, and says which; it never replaces one. If it names a secret your
old folder had, stop: copy that file across from the old folder or your
escrow instead, because a new value cannot read what the old one protected.
Add any new secret to your escrow copy.

**Coming from v0.12.3 or earlier,** `install` also makes a certificate for the
database, because from v1.0.0 every connection to it is encrypted
([The database connection](install.md#the-database-connection)). The first
command that uses the database, normally the backup `upgrade` starts with,
restarts it once so it can use the certificate. That takes a few seconds and
the site answers with an error meanwhile. The old API and worker keep
connecting as they did until step 5 replaces them; from then on the database
refuses a connection without TLS.

Leave the outgoing proxy (`TPS_EGRESS_PROXY`) off until the upgrade has
finished, then turn it on: the old release does not know how to use it.

`upgrade`, in order:

1. Checks every secret is there, and stops if one is missing.
2. Takes a fresh off-site backup (`backup --now`), even if tonight's has
   already run, and stops if it fails. Pass `--without-backup` only if you
   have taken your own copy of the database volume and `secrets/` in the
   last hour. Upgrading from v0.10.0 or earlier, the old backup image does
   not know `--now`, so if the nightly backup ran today, take your own copy
   first.
3. Pulls the new images and checks each signature, as `pull` does. If any
   fails, nothing changes. Otherwise it pins them, keeping the old pins in
   `fairfold.env.previous`.
4. Runs the migrations on their own, all pending ones in one transaction,
   before anything else changes. If any fails, the database is left as it
   was, nothing restarts, the old release keeps running and is pinned
   again (the failed pins are kept in `fairfold.env.failed-upgrade`).
5. Restarts the services on the new images, then checks the API is ready.

When it has finished, point the folder name you use at the new kit, so cron
jobs follow it.

Bash, on the server:

```bash
cd /opt/fairfold && mv release "release-previous-$(date +%Y%m%d)" && mv release-v1.2.0 release
```

Then update the cron lines if they name a version folder.

## After upgrading to v1.2: dates kept with a year typed short

Before v1.2, a browser's date box could keep a year typed as `26` as the year
26, not 2026. From v1.2 Fairfold refuses such a date when somebody enters it.
A date kept earlier is still shown, and a page that saves a whole record asks
for it to be put right before it saves. So find them once, after the upgrade,
and correct each in the console.

This lists every table and column that holds a date before the year 1000. It
reads only, and prints nothing if there are none.

Bash, on the server, from the kit's folder:

```bash
./fairfold compose exec -T postgres psql --username=postgres --dbname=tps -X -q <<'SQL'
DO $$
DECLARE
  col record;
  found bigint;
BEGIN
  FOR col IN
    SELECT table_schema, table_name, column_name
      FROM information_schema.columns
      JOIN information_schema.tables USING (table_schema, table_name)
     WHERE table_type = 'BASE TABLE'
       AND data_type IN ('date', 'timestamp with time zone', 'timestamp without time zone')
       AND table_schema NOT IN ('pg_catalog', 'information_schema', 'pgboss')
     ORDER BY 1, 2, 3
  LOOP
    EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I < %L',
                   col.table_schema, col.table_name, col.column_name, '1000-01-01')
       INTO found;
    IF found > 0 THEN
      RAISE NOTICE '%.%.%: % row(s)', col.table_schema, col.table_name, col.column_name, found;
    END IF;
  END LOOP;
END
$$;
SQL
```

A line such as `grants.payment.due_on: 2 row(s)` names the tool (Grants), the
record (a payment) and the field (when it is due). Open those records in the
console and enter the date again with the full year. Two cases need another
step:

- **A report's due date** is put right with **Move the due date** on the
  grant, which asks for a reason.
- **An instalment already sent to Payments** keeps its date. It no longer
  stops the rest of the schedule from being saved. If the date matters to you,
  cancel the request in Payments, correct the instalment and send it again.

## If something is wrong afterwards

- **The migrations failed.** Nothing restarted and the old release is
  pinned again. Open an issue with the migrations' messages, which
  `upgrade` printed.
- **The new release misbehaves, and its notes do not say No code-only
  rollback.** `./fairfold rollback` pins the previous images and restarts.
  The schema stays at the new version, which the old code tolerates. If the
  new release added a migration, the old images refuse the database:
  `rollback` then says so and changes nothing. It also puts `fairfold.env`
  back as it was before the upgrade, so an outgoing proxy you turned on since
  is off again. It keeps `TPS_AUTH_SECRET_CURRENT` as it is now, because
  `secrets/` does not go back. Your newer settings are in
  `fairfold.env.rolled-back`.
- **Otherwise,** go back to the old release's folder, pull its images again
  with `./fairfold pull --version <old release>`, and restore the backup taken
  at step 1 with `./fairfold restore --replace`
  ([Backups and restores](backup-and-restore.md#restore-for-real)). Releases up
  to v0.12.3 do not have the command. Anything entered since the upgrade is
  lost.

## The server itself

Keep the operating system and Docker patched: unattended security updates
on, and a reboot when the kernel asks. Fairfold's containers restart on
their own after a reboot. The images pin their own base images, and each
release rebuilds them with current security fixes, so upgrading Fairfold is
also how its containers get patched: take every patch release.

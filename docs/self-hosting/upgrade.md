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
git clone --depth 1 --branch v1.1.0 https://github.com/The-Pixel-Scientists/Fairfold.git release-v1.1.0
old=release/infra/compose/selfhost new=release-v1.1.0/infra/compose/selfhost
cp -a "$old/fairfold.env" "$old/secrets" "$old/certs" "$old/acme" "$new/"
[ -d "$old/letsencrypt" ] && cp -a "$old/letsencrypt" "$new/"
[ -f "$old/backup-recipients.txt" ] && cp -a "$old/backup-recipients.txt" "$new/"
cd "$new"
./fairfold upgrade --version v1.1.0
```

`upgrade`, in order:

1. Runs an off-site backup, and stops if it fails. Pass `--without-backup`
   only if you have taken your own copy of the database volume and
   `secrets/` in the last hour.
2. Copies `fairfold.env` to `fairfold.env.previous`.
3. Pulls the new images and checks each signature, as `pull` does. If any
   fails, nothing changes.
4. Runs the migrations, all pending ones in one transaction. If any fails,
   the database is left as it was and nothing restarts: the old release
   keeps running.
5. Restarts the services on the new images, then checks the API is ready.

When it has finished, point the folder name you use at the new kit, so cron
jobs follow it.

Bash, on the server:

```bash
cd /opt/fairfold && mv release "release-previous-$(date +%Y%m%d)" && mv release-v1.1.0 release
```

Then update the cron lines if they name a version folder.

## If something is wrong afterwards

- **The migrations failed.** Nothing restarted. Read
  `./fairfold compose logs migrate`, then `./fairfold rollback` pins the old
  images again, and open an issue with the log.
- **The new release misbehaves, and its notes do not say No code-only
  rollback.** `./fairfold rollback` pins the previous images and restarts.
  The schema stays at the new version, which the old code tolerates.
- **Otherwise,** restore the backup taken at step 1 into a fresh install of
  the old release ([Backups and restores](backup-and-restore.md#restore-for-real)).

## The server itself

Keep the operating system and Docker patched: unattended security updates
on, and a reboot when the kernel asks. Fairfold's containers restart on
their own after a reboot. The images pin their own base images, and each
release rebuilds them with current security fixes, so upgrading Fairfold is
also how its containers get patched: take every patch release.

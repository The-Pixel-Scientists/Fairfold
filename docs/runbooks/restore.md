# Restore the service from a backup

Use this page to bring the service back after data loss: a bad change, the
loss of the London region, or the loss of the Google account. It covers both
the managed service and a self-hosted install. The decisions behind it are in
[ADR 0011](../adr/0011-backups-and-recovery.md) and
[ADR 0027](../adr/0027-erasure-across-modules-and-audit.md).

**Status on 24 December 2026.** On the Compose kit one command does the whole
restore, `./fairfold restore`, and CI runs it on every change: over a running
install, and again on a server that has lost its database and files. Anywhere
else you run the same steps yourself, with the commands on this page. A restore
of a managed database (Cloud SQL) to a point in time has steps with **no
command yet**, and the page gives the by-hand route for each. Steps that wait
for a Google staging project or a PeaSoup account say **Waits for staging** or
**Waits for PeaSoup**. Until a rehearsal has run on those, the recovery times
below are targets, not measurements.

| | |
| --- | --- |
| **Who may run it** | Two named operators: one runs the steps, one watches and signs the restore record. Only operators on the escrow record may recover a private key. |
| **What you need** | The Google Cloud console or `gcloud` (managed service); `pg_restore` and `psql` at PostgreSQL 16 or newer; `age`; an S3 command-line client; the escrowed private key and auth secret; access to the backup store; a clean server. Allow 4 hours for an in-region restore and a working day for an off-site restore. |
| **What usually starts it** | A page for corruption or a bad change; the loss of a region or account; the alert for a missed backup run (no run record for 26 hours) starts the check in [Check the last backup](#check-the-last-backup), not a restore. |

## Rules a restore must not break

- Row-level security stays forced on every tenant table. No application role
  gains `BYPASSRLS`. Only the backup role has it, and you use it for the
  nightly dump and nothing else. Never restore with `pg_dump --enable-row-security`
  or by turning row-level security off.
- Never edit or delete audit rows. Recovery writes its own events.
- Unreleased decisions stay unreleased. No email is sent again except by a
  named staff action.
- Rehearse with synthetic data only. A restore of real data counts as
  production for access, and its environment is destroyed by the end of the
  next working day.

## Choose a path

| What happened | Path | Data lost | Back within |
| --- | --- | --- | --- |
| Bad change or corruption in the last 7 days | [Point-in-time restore](#restore-to-a-point-in-time) (Google: Cloud SQL point-in-time recovery) | Minutes | 4 hours |
| Bad change found 8 to 35 days later | [Point-in-time restore](#restore-to-a-point-in-time), using an automated backup | Up to a day | 4 hours |
| Loss of the London region, the Google account or the production project | [Off-site restore](#restore-from-the-off-site-snapshot) from PeaSoup | Up to 24 hours | About a day |
| PeaSoup is unavailable and you need a monthly or yearly snapshot | [Off-site restore](#restore-from-the-off-site-snapshot) from the Google archive in the separate backup project | Up to a month or a year | About a day |
| Self-hosted, on the Compose kit | [`./fairfold restore`](#restore-on-the-compose-kit) from the nightly snapshot | Since the last backup | Yours to measure: the drill's time, plus the files |
| Self-hosted, any other way | [Off-site restore](#restore-from-the-off-site-snapshot) from the nightly snapshot, or your own base backup and write-ahead log | What your backups hold | Yours to set |

Daily snapshots are kept for 35 days, monthly for 12 months and yearly for
7 years. The key snapshot is kept for 35 days only, whatever the tier, so a
restore from a monthly or yearly snapshot has no keys from its own date: it
uses the newest key snapshot, and re-applying the erasure ledger does the rest.

## Restore on the Compose kit

Follow [Restore for real](../self-hosting/backup-and-restore.md#restore-for-real).
The command does everything between "Before any restore" and "Start the
services" below: it stops the services, loads the snapshot into a second
database, sets restore mode, cancels the jobs the backup caught waiting,
carries over erasures made since the backup, erases everyone again in every
tool, puts back the files and swaps the databases. Then come back here for
[Accept the restore](#accept-the-restore).

If it stops, it says so, and the live database is as it was. What it can stop
on, and what to do:

| It says | What to do |
| --- | --- |
| "This install already holds" | You are replacing a working install. Add `--replace` if you mean to. |
| "Still connected to" | Something other than Fairfold has the database open. Close it. |
| "The secrets here are not the ones this backup was made with" | Copy the whole `secrets/` folder back from escrow. |
| "The identity does not open this snapshot" | Use the private key for the snapshot's key id. |
| "The erasures in ... could not be read" | The old database is damaged. Find out who was erased since the backup some other way, then add `--without-newer-erasures`. |
| "Left out ... no event in the audit log" | It went on. Check each id as [step 1 here](#re-apply-the-erasure-ledger) says. |
| An organisation it could not finish erasing in | See [Re-apply the erasure ledger](#re-apply-the-erasure-ledger), then run the restore again. |

## Before any restore

1. **Export the erasure ledger from the live database, if it can still be read.**
   Restoring to a point earlier than the latest loses every erasure made after
   that point unless you do. Connect with the credential your install uses for
   operators and run, for each tenant:

   ```sql
   SELECT set_config('app.tenant_id', '<tenant-id>', false);
   COPY (SELECT id, subject_party_id, kind, subject_key_id, audit_event_id, erased_at
         FROM app.erasure_ledger ORDER BY erased_at) TO STDOUT WITH CSV HEADER;
   ```

   You must be a role that can read the table: `migrator` (the table owner)
   reads it only with a tenant set. Save each file in a protected place on the
   restore host. It holds ids and times only. `restore.ts settle` reads them from the live
   database for you, so you need this only when the two are on different servers.
   Success: one file per tenant, and the row count of each matches
   `SELECT count(*) FROM app.erasure_ledger` for that tenant.
2. **Stop the API, the worker, the backup job and any scheduler**, and hold
   them at zero instances. On the managed service, set Cloud Run's instances to
   zero. On a self-hosted stack, `docker compose stop api worker`. Success:
   nothing is serving and nothing connects to the database.
3. **Write down the time the restore starts** and the names of both operators.
   Keep them in the escrow record's access log. The Compose kit also adds a
   line to `restores.log` when a restore ends.

## Check the last backup

When the missed-run alert fires, read the newest run record in the backup
store's `runs/` prefix. It is plain and holds a run id, an outcome code, the
tier and counts. Outcome `ok` or `already_complete` means the night is done.
Any other code names the cause: for example `bucket_lock_missing`,
`role_not_exempt` or `dump_failed`. The full list is in
[the backup job's README](../../infra/backup/README.md). Fix the cause and run
the job again before the day ends in UTC, so a first-of-the-month or
1 January snapshot is not lost to a later tier.

## Restore to a point in time

Use this for a fault inside the region. **Waits for staging:** Cloud SQL's
point-in-time recovery has not been run in this project.

1. **Choose the target time in UTC**, just before the fault, for example
   `2026-12-01T09:14:00Z`. Write down why you chose it.
2. **Restore to a new instance, never over the live one.**
   - Managed service (Google): in Cloud SQL, clone the instance to a point in
     time as a new instance. With `gcloud`:
     `gcloud sql instances clone <source-instance> <new-instance> --point-in-time <target-time-utc>`.
   - Self-hosted: restore your base backup to a new server and replay the
     write-ahead log to the target time with `recovery_target_time`. If you
     keep only the nightly snapshots, use
     [the off-site steps](#restore-from-the-off-site-snapshot) instead.
   Success: the new instance accepts a connection and shows data from the
   target time.
3. **Run the roles script on the new instance**, before anything connects.
   It sets the passwords and checks every role. Use the mode the target needs:
   `TPS_DB_ADMIN_MODE=managed` (with `TPS_DB_SUPERUSER` set to the admin role)
   on a managed database, the default on a server where you are the superuser.
   Run `node packages/db/scripts/db.ts prepare` with the database settings for
   the new instance. Success: the command ends without an error, and the
   roles check passes. If it refuses, read the message: it names the role or
   attribute that is wrong. **Waits for staging:** whether Cloud SQL lets its
   admin role give the backup role its row-security exemption is not yet
   known (ADR 0011).
4. **Check the schema version.** Run `node packages/db/scripts/db.ts up`.
   Success: "No pending migrations." If migrations run, the target time was
   before the current release; the services must run the release that matches
   the schema you end up with.
5. **Check row-level security.** Connect as the superuser and run:

   ```sql
   SELECT c.oid::regclass AS table_without_forced_policy
     FROM pg_class c
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.relkind = 'r' AND NOT c.relforcerowsecurity;
   SELECT rolname FROM pg_roles WHERE rolbypassrls AND rolname <> 'backup_reader';
   ```

   Success: both return no rows. If either returns a row, do not go on. Report
   the table or role. The full catalogue test (`pnpm test:db`)
   checks the same on a development database and is the reference for what
   "right" means.
6. **Complete [the steps after every restore](#steps-after-every-restore)**
   before you point anything at the new instance.
7. **Point the services at the new instance** (managed service: change the
   database host setting in Terraform and apply it; self-hosted: change
   `TPS_DB_HOST`, `TPS_DB_PORT` and `TPS_DB_NAME`), then start them in the
   order in [Start the services](#start-the-services).
8. **Keep the old instance until the restore is accepted.** Stop it taking
   writes (remove its network access) but do not delete it. Delete it only
   after the acceptance checks pass and a second operator agrees in writing,
   and within the retention rules for data it holds. The old instance holds
   `app.subject_key` in full, so never keep it longer than 35 days.

If the new instance cannot be used, the live instance is untouched. Start the
services against it again and choose another target time.

## Restore from the off-site snapshot

Use this to restore into a clean environment, for a real loss or for a
rehearsal. **Waits for PeaSoup:** the nightly snapshot has not run against
PeaSoup. **Waits for staging:** the restore host and the Google archive in the
backup project do not exist yet. Everything here also works against any
S3-compatible store, and against a local test store with
`bash infra/backup/test/restore.sh`, which does steps 2 to 7 against a throwaway
key and compares row counts and file hashes.

1. **Prepare a clean host** with `age`, `pg_restore`, `psql`, `sha256sum` and
   the S3 client, and an empty PostgreSQL 16 or newer server that is not
   reachable from the internet. For a rehearsal, remove the host's route to
   SMTP, webhooks and anywhere but the backup store.
2. **Pick the snapshot by its manifest.** List `manifests/` in the backup
   store and choose the newest key ending `.age` (or the one for the date you
   need). A snapshot with no manifest is incomplete: never use it.
   Success: you have a manifest key such as `manifests/<snapshot-id>.age`.
3. **Recover the private key** for the manifest's key id, following
   [Recover keys from escrow](#recover-keys-from-escrow). Success: the key file
   is on the restore host only.
4. **Decrypt the manifest** and read it:

   ```
   age --decrypt -i <private-key-file> -o manifest.json manifest.json.age
   ```

   It lists the format version, the key id of every object, the migration and
   roles script versions, the PostgreSQL version that wrote the dump, the
   tier, the dumps, the key snapshot and each file. If the manifest's key id
   is not one you hold, go back to step 3 for that version.
5. **Check every object's SHA-256 against the manifest.** For each dump, the
   key snapshot and each file, fetch the object, compare the SHA-256 of the
   encrypted object with `object.sha256`, then decrypt it and, for files,
   compare the SHA-256 of the result with `contentSha256`. Stop on any
   mismatch and report it: the copy is damaged or tampered with.
6. **Make the database the snapshot goes into.** The API image holds the
   command. Run it with the migrate job's settings, as the server's superuser,
   with nothing else connected:

   ```
   node packages/db/scripts/restore.ts prepare
   ```

   It sets up the roles and an empty database beside the live one, with
   `_restored` on the end of its name. It refuses if the live database already
   holds organisations, unless you add `--replace`.
7. **Load the snapshot.** The backup image holds the script. Run it with the
   backup job's `TPS_BACKUP_STORE_*` settings, and:

   | Setting | Value |
   | --- | --- |
   | `TPS_DRILL_HOST` | The new server's host name, on port 5432 |
   | `TPS_DRILL_TLS_CA_FILE` | The certificate authority of a server reached over a network, whose name is then checked. Without it the connection is not encrypted, so leave it out only on a private network |
   | `TPS_DRILL_POSTGRES_PASSWORD_FILE` | A file holding the superuser's password |
   | `TPS_DRILL_IDENTITY_FILE` | The private key from step 3 |
   | `TPS_RESTORE_DATABASE` | The new database's name, where it is not `tps_restored` |

   ```
   sh infra/compose/selfhost/restore.sh database <snapshot-id>
   ```

   It loads the dump and the newest key snapshot, and stops at the first error.
   Success: it prints the rows, tables and organisations it loaded.

   **Never load the dump with `--no-owner` or `--no-privileges`**, as this page
   once said to. Every row comes back and the counts match, but the application's
   roles can use none of it, so nothing can sign in. If you load it another way,
   connect as the superuser and keep the owners and rights. That needs a true
   superuser, so an off-site snapshot cannot be loaded into Cloud SQL.

   Then settle it, from the API image again, with the platform key
   (`TPS_SUBJECT_KEK_FILE`) as well:

   ```
   node packages/db/scripts/restore.ts settle
   ```

   It checks the platform key opens the snapshot's keys, sets restore mode,
   cancels waiting jobs, applies any newer migrations, and carries over the
   erasures only the live database knows of.
8. **Erase people again, then restore the files.** Run
   `node apps/api/src/operator/erase-again.ts` as
   [Re-apply the erasure ledger](#re-apply-the-erasure-ledger) step 2 says, with
   `TPS_DB_NAME` naming the restored database. Then, as step 7, with the file
   store's settings (`TPS_STORAGE_ENDPOINT`, `TPS_STORAGE_REGION`,
   `TPS_STORAGE_BUCKET`) and `TPS_BACKUP_SOURCE_CREDENTIALS_FILE` naming a key
   that may write to it:

   ```
   sh infra/compose/selfhost/restore.sh files <snapshot-id>
   ```

   It checks each file against its hash and puts it at
   `clean/<tenant-id>/<file-id>`, leaving out the files of anyone erased. No
   snapshot holds the `withheld/` prefix. Then swap the databases:

   ```
   node packages/db/scripts/restore.ts finish
   ```

   It refuses while any organisation is still to be erased again. Success:
   "Cleared restore mode", and the name the old database is kept under.
9. **Restore [the auth secret](#restore-the-auth-secret)**, and read
   [the steps after every restore](#steps-after-every-restore) for anything the
   commands could not settle. They have done the rest.
10. **Start the services** in [the order below](#start-the-services).

If a step fails, stop. Nothing has touched the live service, so you can start
again from the failed step with a fresh database.

## Recover keys from escrow

The backup job holds only public keys. The private keys, the auth secret
and every platform key version are in escrow, outside Google and apart from
the backup store. Where the escrow is held is on the escrow record, which is
kept off this repository. The escrow record must list: each key id, who
holds each copy, how to request it, and the date of every recovery.

- **Who may ask.** Only a named operator on the escrow record. A second
  named person must approve the request. **Decided:** a two-person rule,
  because the keys decrypt every tenant's data.
- **Which key.** The manifest's `keyId`, and every `keyId` inside it, name the
  key versions you need. Older snapshots need older versions, which stay in
  escrow for at least 7 years after the last copy they protect expires.
- **Where you use it.** Only on the restore host. Never upload a private key to
  Google, PeaSoup, a ticket or a chat. Do not generate keys on a production
  host.
- **Afterwards.** Delete the key from the restore host when the restore is
  accepted (a rehearsal host is destroyed by the end of the next working day),
  and record the recovery: who asked, who approved, which key ids, when, and
  why. The escrow record is where you write it; no command does.

## Steps after every restore

These apply to every path. A restore is not finished until they are done, and
until they are, no user may reach the service. `./fairfold restore` and
`restore.ts` do all but the first. Do them by hand after a point-in-time
restore of a managed database.

### Restore the auth secret

TOTP secrets and SSO secrets are encrypted with the auth secret, so a restore
without it brings back users who cannot sign in. Take the current auth secret
and **every older version** from escrow, put each in the secret store the API
reads, and name them as
[the rotation runbook](secret-rotation.md#add-the-new-version) describes
(`TPS_AUTH_SECRET_<n>` and `TPS_AUTH_SECRET_CURRENT`). Do the same for the
platform key (`TPS_SUBJECT_KEK_FILE` and `TPS_SUBJECT_KEK_VERSION`), or erased
people's audit values stay unreadable.

### Set restore mode

Restore mode is one row, `app.restore_mode`, and only `migrator` can write it.
Its job is to tell the application that the data came from a restore.

`restore.ts settle` sets it. The API and the worker do not read it, so you hold
them at zero instances yourself (the step "Before any restore"). By hand, on the
restored database, as `migrator` and as the first write before anything else
connects:

```sql
UPDATE app.restore_mode SET active = true, request_id = gen_random_uuid();
SELECT request_id FROM app.restore_mode;
```

Write down the `request_id`. It ties every re-apply event to this restore.
Success: the second statement returns one id.

### Settle jobs and email

A restore brings back the job tables with their waiting, retrying and active
jobs, so a worker that started now could send release or reminder emails again.

1. **Cancel the restored jobs before the worker starts.** `restore.ts settle`
   does. By hand, on the restored database, as the database's administrator:

   ```sql
   UPDATE pgboss.job SET state = 'cancelled', completed_on = now()
    WHERE state IN ('created', 'retry', 'active');
   ```

   The worker sets up its recurring jobs again when it starts.
2. **Do not resend release emails.** Pending decision emails (in the grants
   module) and the pending rows in other modules' outboxes stay pending.
   Nothing sends them by itself. Staff resend them by name from the console,
   after you give them the count per round, because some may have gone out
   after the snapshot. A decision stays private until released, and a
   released decision keeps its "sent" record (architecture rules 8 and 9).

### Re-apply the erasure ledger

This is the step that stops erased people coming back. Run it after every
restore and before any user traffic. Running it again is safe: it changes
nothing the second time.

1. **Put back ledger rows found only in a copy.** Where the live database can
   still be read, `restore.ts settle` does this for every row with an audit
   event, and lists the rest for you to check. Otherwise compare the live export from
   [Before any restore](#before-any-restore) (and the newest off-site copy of
   the ledger, once the job writes one: **no command yet**) with
   the restored `app.erasure_ledger`. For each row that is in the export and
   not in the restored table, check it against evidence that storage access
   alone cannot produce: the erasure's audit event in the live export, or the
   tenant's written confirmation. For each row you confirm, run as `migrator`,
   with that tenant set:

   ```sql
   SELECT set_config('app.tenant_id', '<tenant-id>', false);
   SELECT app.restore_erasure_ledger_row(
     '<ledger-id>', '<subject-party-id>', '<kind>',
     <subject-key-id-or-null>, '<audit-event-id-or-null>', '<erased-at>');
   ```

   Copy every value from the row, `kind` included. It is `party_erased`,
   `subject_key_destroyed` or `case_client_erased`, where the id is a Case
   Management client's.

   It returns `true` when it inserted a row and writes
   `platform.erasure_ledger.row_restored`. An unconfirmed row erases no one:
   record it as a possible planted object, and list it again on every later
   restore.
2. **Erase everyone in the ledger again, in every tool.** Run the operator
   command from the release you restored to, with the worker's database
   settings (`TPS_DB_HOST`, `TPS_DB_NAME`, `TPS_DB_APP_WORKER_PASSWORD_FILE`)
   and the operator commands' usual mail and console settings. It sends no
   email. Bring the schema up to date first, or a backup from an older release
   is missing the rules it needs: `node packages/db/scripts/db.ts up` ends
   with "No pending migrations.", or on the Compose kit
   `./fairfold compose run --rm migrate` ends without an error.

   | Where | Command |
   | --- | --- |
   | The Compose kit | `./fairfold erase-again` |
   | Anywhere else, in the API image | `node apps/api/src/operator/erase-again.ts` |

   It works through every tenant, whatever its status, because a suspended
   tenant is live again the moment it is reactivated. For each it erases the
   listed people and organisations, removes any membership the restore gave
   back, destroys their keys, and then clears what each tool holds about them:
   applications, reports, messages and documents, CRM and logged emails with
   their attachments, Due Diligence, Payments, Governance, Forms, Data
   Protection, cases and every other tool. It prints one line of counts for each
   tenant, and leaves out any count of cases, which would say that somebody had
   one.

   Success: it ends with "Done for" and the number of tenants, and the ledger
   rows it counts for a tenant equal that tenant's rows in
   `app.erasure_ledger`. "Not in the restored data" counts people the backup
   never held; their ledger rows are kept, so they reach every later backup.

   A tenant that fails is undone and named, and the others go on. The restore
   is not finished until a run ends with none:
   - *An erased person is its only administrator.* The tenant must name
     another member as administrator in writing. You make that change, then
     run the command again with `--tenant <tenant-id>`.
   - *Failed in a tool, with a code.* Report the line it printed, and leave
     restore mode on.

   **Do not run `SELECT app.reapply_erasure_ledger()` by hand instead.** It is
   the command's first step only: it erases the person's own record, their
   cases and their applications' answers and files, and leaves everything the other tools hold
   about them. Releases up to v0.12.3 had nothing else, so if you restored on
   one of those, upgrade, set restore mode again with the services stopped, and
   run the command.
3. **Files.** An erased person's files are not put back by `restore.sh files`.
   Where the file store itself survived, the worker's nightly job removes every
   file the restored database no longer lists, or lists as erased, from the
   first night after it starts.

### Clear restore mode

`restore.ts finish` makes this check and refuses without it. By hand, clear it
only after every tenant has its `platform.erasure.reapplied` event for this
restore's request id. That event is written once every
tool is done; `platform.erasure_ledger.reapplied` alone means only the first
step ran. Check each tenant the command listed:

```sql
SELECT set_config('app.tenant_id', '<tenant-id>', false);
SELECT count(*) FROM app.audit_event
 WHERE action = 'platform.erasure.reapplied' AND request_id = '<request-id>';
```

Each tenant must return 1 or more. Then, as `migrator`:

```sql
UPDATE app.restore_mode SET active = false, request_id = NULL;
```

Never clear it with a tenant missing.

## Start the services

Start in the order the stack uses, and wait for each to be healthy:

1. The migrate job (`node packages/db/scripts/db.ts prepare up`).
2. The API.
3. The worker, only once jobs are settled.
4. The console and the portal, then the reverse proxy.

Managed service: scale Cloud Run services up in that order. Self-hosted:
`docker compose up -d` brings them up in dependency order.

## Accept the restore

Do all of these before you declare the restore done, and write the result in
the restore record.

1. **Row counts.** For two tenants, compare the per-table counts of the restored
   database with the manifest's source (the test script prints the same
   comparison). They must match, apart from rows created after the snapshot.
2. **Isolation.** The row-level security query in step 5 of the point-in-time path
   returns no rows, and a sign-in as a user of tenant A shows no data from tenant B.
3. **Sign-in.** Sign in with a password and TOTP, and with an SSO provider if
   the tenant has one. If TOTP fails, the auth secret is wrong or an old
   version is missing: stop and go back to
   [Restore the auth secret](#restore-the-auth-secret).
4. **Files.** Compare the file hashes against the manifest (step 5 of the
   off-site path) and download one file through the portal. Its bytes must
   match its hash.
5. **Audit.** Each tenant has `platform.erasure_ledger.reapplied` and
   `platform.erasure.reapplied`, and, for any confirmed row,
   `platform.erasure_ledger.row_restored` events. No audit row
   was edited or deleted.
6. **Timings.** Write down the time of each step and the total, in UTC, for
   the rehearsal log. The quarterly rehearsal alternates this path and the
   point-in-time path; once a year it restores a yearly snapshot, which also
   proves the dump still restores into a current PostgreSQL and the escrowed
   keys still work.

## If a restore fails

Nothing in this runbook changes the live service until you point services at
the new database. If you have not, start again with a fresh database. If you
have, point them back at the old instance (kept under
[the point-in-time path](#restore-to-a-point-in-time) step 8). Report the failed
step and its output, with no data in it, to the lead.

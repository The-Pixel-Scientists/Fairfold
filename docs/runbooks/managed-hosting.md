# Host Fairfold for a client

Use this page to run Fairfold for a client as a hosted service: one install
of the self-hosting kit per client, on its own small server, at a subdomain
of ours or at the client's own domain. Every hosted client runs exactly what
a self-hoster runs, from the same signed release images, so this page adds
the hosting steps around [Install Fairfold on your own server](../self-hosting/install.md)
and does not repeat it.

Every command block says which shell it is for.

## Before you start

- The client has agreed in writing to be hosted, and the paperwork below is
  signed or in hand. No real personal data goes on the server before it is.
- You have the client's **name**, its organisation's **slug** (3 to 40 lower
  case letters, numbers and single hyphens, starting with a letter, such as
  `harbour-trust`), the **address of its first administrator**, and which
  **tools** it has agreed to use.
- You have chosen the host names. On ours they are
  `<slug>.fairfold.org.uk` for the console and `apply.<slug>.fairfold.org.uk`
  for the portal. On the client's own domain, the client makes the DNS
  records and tells you the names.
- You can sign in to the DNS for fairfold.org.uk, the server provider and
  the backup provider, and you hold the team's escrow for backup keys and
  secrets.

## Paperwork

As host we process the client's data on its behalf, so before go-live:

- [ ] A data processing agreement with the client, naming us as processor.
- [ ] Our list of sub-processors given to the client: the server provider,
      the backup provider, the mail relay, and where each keeps data.
- [ ] The server and the backup bucket are in the country or region the
      agreement names (for a UK client, the UK or the EU).
- [ ] The client's own data protection record names the install, and its
      DPIA covers it where it needs one.
- [ ] The price, covering the server, the backup storage, the relay and our
      time, is agreed.

## 1. Order the server

A server with 2 vCPUs, 4 GB of memory and 40 GB of disk is enough for a
small funder; ClamAV alone needs about 1.5 GB of memory. Choose Ubuntu 24.04
or Debian 13, in the region the agreement names, with a public IPv4 address.
Turn on the provider's snapshots if it has them: they are not the backup,
but they make rebuilding the server quicker.

Name the server after the client (`fairfold-harbour-trust`), so nobody has
to guess whose it is.

## 2. Make the DNS records

On our domain, add two A records (and AAAA records if the server has IPv6)
in the fairfold.org.uk zone, both pointing at the server:

| Name                  | Type | Value             |
| --------------------- | ---- | ----------------- |
| `harbour-trust`       | A    | the server's IPv4 |
| `apply.harbour-trust` | A    | the server's IPv4 |

On the client's domain, send the client the same two records for its names
and wait until both resolve to the server.

Bash, on your machine:

```bash
dig +short harbour-trust.fairfold.org.uk apply.harbour-trust.fairfold.org.uk
```

## 3. Install

Follow [Install Fairfold on your own server](../self-hosting/install.md)
from step 1 to step 6 on the new server, with the host names above, the
newest release without a "no published images" notice, and Let's Encrypt
for the certificate. For mail, use our relay with a sender address the
relay may send for, such as `no-reply@harbour-trust.fairfold.org.uk`, or
the client's own relay if it has one.

Copy `secrets/` into the escrow, under the client's name, before you go on.
Without `auth_secret` and `subject_kek`, a restored database cannot be read.

## 4. Backups to our bucket

Each client gets its own bucket, with object lock, at a provider other than
the server's, and its own pair of backup keys.

1. Make the two backup keys away from the server, as
   [Backups and restores](../self-hosting/backup-and-restore.md) step 1
   says. Put both private keys in the escrow under the client's name; only
   the public keys go to the server.
2. Make the bucket and its access key as step 2 says. Name it
   `fairfold-<slug>-backups`. Give the key access to that bucket alone.
3. Run the first backup and a restore drill, and keep the times.

Bash, on the server, in the kit folder:

```bash
./fairfold backup
./fairfold restore-drill --identity /tmp/backup-key.txt && shred -u /tmp/backup-key.txt
```

Then add the nightly backup and the certificate renewal to the crontab, as
the install and backup pages show.

## 5. Monitoring

Add the kit's own check to the crontab, mailing our operations address on
any failure.

Bash, on the server (`crontab -e`, at the top and one line):

```bash
MAILTO=ops@example.org
*/15 * * * * cd /opt/fairfold/release/infra/compose/selfhost && ./fairfold check --quiet
```

It checks the services and the API, the certificate's expiry, the age of
the last backup and restore drill, and free disk space
([Keep an eye on it](../self-hosting/install.md#keep-an-eye-on-it)). Add
both host names to our outside uptime monitor too, which tells us when the
whole server is down, since then nothing on it can mail us.

## 6. First organisation and hand-over

Bash, on the server, in the kit folder:

```bash
./fairfold first-run --slug harbour-trust --name 'Harbour Trust' \
  --admin-email alex@harbourtrust.org.uk --modules grants,crm
```

The administrator gets the invitation. Tell them, outside the email, to
expect it, and send them [Your first round](../admin/first-round.md) and the
[administrator guide](../admin/README.md). Record in the client's file:
the server, its host names, the release, the bucket, which escrow entries
hold its keys and secrets, and the first drill's time.

## Upgrades

Roll a new release out to each client in turn, the least busy first, and
read the release notes before the first.

Bash, on each server, in the kit folder:

```bash
./fairfold upgrade --version vX.Y.Z
./fairfold check
```

`upgrade` takes a fresh backup first and stops if anything fails, with the
old release still running ([Upgrades](../self-hosting/upgrade.md)). Run a
restore drill after the upgrade on at least the first client. Agree a
regular window with the clients, and tell them before an upgrade that
changes what they see.

## Moving a client to its own domain

The data stays where it is; only the host names change.

1. The client makes the two DNS records for its names, pointing at the
   server.
2. Set `TPS_CONSOLE_HOST` and `TPS_PORTAL_HOST` in `fairfold.env` to the
   new names, get a certificate for them with
   `./fairfold certificate letsencrypt --email <address>`, and run
   `./fairfold up`.
3. Tell every user beforehand: links in old emails stop working, and a
   passkey belongs to the host name it was made on, so each person signs in
   with their password and authenticator once and adds a new passkey.
   Authenticator apps keep working.
4. Change the sender address if the client wants mail from its own domain,
   once its relay or ours may send for it.
5. Remove our two DNS records a month later.

## When a client leaves

1. Agree the date and what the client takes: usually an export of its data
   and, if it will self-host, the escrowed secrets and backup keys for its
   install.
2. Take a last backup and run a last restore drill.
3. Hand over what was agreed, through a channel the agreement names.
4. Stop the server and delete it. Remove the DNS records and the server's
   monitoring.
5. The backup bucket's object lock keeps snapshots until their retention
   ends. Keep the bucket, and its keys in escrow, until the last snapshot
   expires or the agreement says to delete it sooner, and note the date in
   the client's file.

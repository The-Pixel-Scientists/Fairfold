# Host Fairfold for a client

Use this page to run Fairfold for a client as a hosted service: one install
of the self-hosting kit per client, on its own small server, at a subdomain
of ours or at the client's own domain. Every hosted client runs exactly what
a self-hoster runs, from the same signed release images, so this page adds
the hosting steps around [Install Fairfold on your own server](../self-hosting/install.md)
and does not repeat it.

Every command block says which shell it is for.

## What we host on

Each hosted client gets the same three providers, which the data processing
agreement lists as sub-processors:

| What             | Provider                        | Where                    |
| ---------------- | ------------------------------- | ------------------------ |
| The server       | Krystal, cloud VPS              | United Kingdom (London)  |
| Off-site backups | Scaleway Object Storage         | France (Paris, `fr-par`) |
| Outgoing mail    | Postmark, one server per client | United States            |

We do not offer a shared install at the moment: every client gets its own
server. [A shared install for small funders](#a-shared-install-for-small-funders)
keeps the steps for when we do.

### The pilot for small charities

Take no more than five charities, each on its own server as this page
describes, not on a shared install: when one leaves, its server, its secrets
and its backup keys go without touching anyone else's.

Switch on only Bid Manager, Organisation Profile and Funding Map
(`--modules finder,passport,atlas`), which hold far less personal data than
Case Management, Volunteers or Fundraising. Name the grant files the Funding
Map reads first ([Open grants data](../self-hosting/open-grants.md)), or it is
empty.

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
small funder; ClamAV alone needs about 1.5 GB of memory. Order it as a
Krystal cloud VPS in London. Choose Ubuntu 24.04 or Debian 13, with a
public IPv4 address.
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
for the certificate. For mail, set up Postmark as below, or use the
client's own relay if it has one.

### Mail through Postmark

Each client gets its own Postmark server, so one client's bounces or
complaints never touch another's sending, and the server can go with the
client if it leaves.

1. In Postmark, make a server named after the client
   (`Fairfold harbour-trust`).
2. Add the sending domain under **Sender signatures**: ours
   (`harbour-trust.fairfold.org.uk`) or the client's. Postmark shows a DKIM
   TXT record and a Return-Path CNAME; make both (in Krystal's DNS for our
   domain, or send them to the client) and wait until Postmark marks both
   verified.
3. On the server, add a **Broadcasts** message stream for mailings from
   Communications, beside the default transactional stream that carries
   sign-in codes, invitations and notices. Ask Postmark support to switch
   the Broadcasts stream to your own unsubscribe process: Fairfold already
   puts its own unsubscribe link and one-click headers on every mailing and
   keeps the consent record, so Postmark's own link would only duplicate it.
4. Turn SMTP on in the server's settings, and make an **SMTP token** on each
   stream. A token is an access key (the user) and a secret key (the
   password), and it chooses its stream, so no extra header is needed.

In `fairfold.env`:

```bash
TPS_SMTP_HOST=smtp.postmarkapp.com
TPS_SMTP_PORT=587
TPS_SMTP_TLS=starttls
TPS_SMTP_FROM=no-reply@harbour-trust.fairfold.org.uk
TPS_SMTP_USER=<transactional stream's access key>
TPS_SMTP_MAILING_HOST=smtp-broadcasts.postmarkapp.com
TPS_SMTP_MAILING_USER=<Broadcasts stream's access key>
```

The two secret keys go in `secrets/smtp_password` (transactional) and
`secrets/smtp_mailing_password` (Broadcasts), each with `chmod 600`, as the
install page shows for the relay password. Then check both relays before the
first organisation is made: `./fairfold mail-test --to <your address>` sends
one message through each.

Copy `secrets/` and `fairfold.env` into the escrow, under the client's name, before you go on.
Without `auth_secret` and `subject_kek`, a restored database cannot be read.

## 4. Backups to our bucket

Each client gets its own bucket on Scaleway Object Storage in Paris, with
object lock, and its own pair of backup keys.

1. Make the two backup keys away from the server, as
   [Backups and restores](../self-hosting/backup-and-restore.md) step 1
   says. Put both private keys in the escrow under the client's name; only
   the public keys go to the server.
2. Make the bucket and its access key as step 2 says. Name it
   `fairfold-<slug>-backups`, in the `fr-par` region, with object lock
   turned on as it is made (it cannot be turned on later). Give the key
   access to that bucket alone, through a Scaleway IAM application with a
   policy for that bucket.

   In `fairfold.env`:

   ```bash
   TPS_BACKUP_STORE_ENDPOINT=https://s3.fr-par.scw.cloud
   TPS_BACKUP_STORE_REGION=fr-par
   TPS_BACKUP_STORE_BUCKET=fairfold-harbour-trust-backups
   TPS_BACKUP_KEY_ID=backup-1
   ```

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

That example is a funder. For a charity in the pilot, use
`--modules finder,passport,atlas` instead.

The administrator gets the invitation. Tell them, outside the email, to
expect it, and send them [Your first round](../admin/first-round.md) and the
[administrator guide](../admin/README.md).

If the invitation never arrives, the relay refused it, or the link runs out
after 7 days unused, send another. It works only while the organisation has
no active administrator, and revokes the one still waiting:

```bash
./fairfold invite-admin --slug harbour-trust --admin-email alex@harbourtrust.org.uk
```

Record in the client's file:
the server, its host names, the release, the bucket, which escrow entries
hold its keys and secrets, and the first drill's time.

## A shared install for small funders

Not offered at the moment. The data processing agreement promises each client
its own server, so change the agreement before using these steps.

Funders too small for a server of their own share one install: one server,
one database, one backup bucket and one Postmark server, with each funder as
an organisation of its own. Fairfold keeps organisations apart in the
database itself (every table is filtered by organisation, below the API), so
one funder never sees another's records; what they share is the server, the
host names and the sender address.

- Set it up once, as an own-server client named `shared`, with host names
  such as `funders.fairfold.org.uk` and `apply.funders.fairfold.org.uk`, and
  a sender such as `no-reply@funders.fairfold.org.uk`. Each funder's pages
  sit under its slug on those names (`/harbour-trust/...`).
- Add each funder with `create-tenant`, which takes the same options as
  `first-run` and sends its administrator the invitation. If that
  invitation is lost, `invite-admin` sends another, as in step 6.

  Bash, on the shared server, in the kit folder:

  ```bash
  ./fairfold create-tenant --slug harbour-trust --name 'Harbour Trust' \
    --admin-email alex@harbourtrust.org.uk --modules grants,crm
  ```

- Tell each funder, before it signs, what it shares: mail goes from the
  shared sender address, upgrades and maintenance windows are the same for
  everyone, and a restore puts back the whole install, not one funder.
- Keep an eye on the server as funders join: when ClamAV and the database
  start to crowd it, move to a larger server before adding more.
- A funder that outgrows the shared install, or leaves, takes an export of
  its data. The shared install's escrowed secrets and backup keys stay with
  us, since they open every funder's data. The kit has no command yet to
  remove one organisation from a shared install, so the agreement should
  say how long its data stays there after it leaves (until its backups
  expire, at most) and that its users are removed from the team at once.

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
3. Tell every user beforehand: links in old emails stop working, and each
   person signs in again. Their password and authenticator app keep working.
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

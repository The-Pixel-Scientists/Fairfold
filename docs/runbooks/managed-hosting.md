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

| What             | Provider                | Where                    |
| ---------------- | ----------------------- | ------------------------ |
| The server       | Krystal, cloud VPS      | United Kingdom (London)  |
| Off-site backups | Scaleway Object Storage | France (Paris, `fr-par`) |
| Outgoing mail    | iridis mailRelay        | United Kingdom           |

Small funders can share one install instead of having a server each: see
[A shared install for small funders](#a-shared-install-for-small-funders).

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
for the certificate. For mail, set up iridis mailRelay as below, or use the
client's own relay if it has one.

### Mail through iridis mailRelay

We have not set this up for a client yet. The steps follow what iridis
[publishes](https://portal.iridis.uk/knowledgebase/article/802/faq--mailrelay-service-setup/),
and [what to confirm first](#confirm-with-iridis-before-the-first-client) lists
what it does not say.

iridis lets a server in by its **IP address** and the **domain** it sends from,
which are registered together. Its setup guide asks for no user name or
password. Any server on a package can send as any domain on it, so give each
client a package of its own, never a place on another client's.

1. Order a mailRelay package. The smallest takes 10,000 emails a month. New
   orders are checked by hand, so allow a working day.
2. Open a support ticket to register the server's public IPv4 address and the
   sending domain: ours (`harbour-trust.fairfold.org.uk`) or the client's.
3. Make these DNS records, in Krystal's DNS for our domain, or send them to
   the client. iridis reads the SPF record to check the domain is ours to send
   from, and may ask for one more TXT record.

   | Name                                | Type  | Value                                  |
   | ----------------------------------- | ----- | -------------------------------------- |
   | `harbour-trust`                     | TXT   | `v=spf1 include:spf.uksmtp.co.uk -all` |
   | `uksmtp10._domainkey.harbour-trust` | CNAME | `uksmtp10._domainkey.uksmtp.co.uk`     |
   | `uksmtp20._domainkey.harbour-trust` | CNAME | `uksmtp20._domainkey.uksmtp.co.uk`     |
   | `_dmarc.harbour-trust`              | TXT   | `v=DMARC1; p=quarantine`               |

   A domain has only one SPF record. If the client's already has one, add
   `include:spf.uksmtp.co.uk` to it, before the `all` at the end. Leave a
   DMARC record it already has as it is.

4. In `fairfold.env`, leave the user empty and make no `secrets/smtp_password`:

   ```bash
   TPS_SMTP_HOST=relay.uksmtp.co.uk
   TPS_SMTP_PORT=587
   TPS_SMTP_TLS=starttls
   TPS_SMTP_FROM=no-reply@harbour-trust.fairfold.org.uk
   TPS_SMTP_USER=
   ```

5. Check it before the first organisation is made. Read the headers of the
   message that arrives: SPF, DKIM and DMARC should each say `pass`.

   Bash, on the server, in the kit folder:

   ```bash
   ./fairfold mail-test --to you@example.org
   ```

Mailings from Communications go through the same relay. Fairfold adds its own
unsubscribe link and one-click headers to each one and keeps the consent
record. To send them through another relay, set `TPS_SMTP_MAILING_HOST` as the
[install page](../self-hosting/install.md#3-fill-in-your-settings) describes.

**A new IP address stops the mail.** When a server is rebuilt, replaced or
restored elsewhere, ask iridis to register the new address and remove the old
one, and run `mail-test` again before you tell anyone it is back.

#### Confirm with iridis before the first client

- [ ] It is content for us to hold one package per client.
- [ ] Mailings may go through the same package as sign-in codes and notices.
- [ ] The two DKIM names above are the current ones (an older iridis article
      gives others), and whether signing has to be switched on by ticket.
- [ ] Which address bounces go to, and how complaints reach us. Fairfold sees
      only an address refused while it is sending.
- [ ] The hourly and daily sending limits of the package.
- [ ] The other companies that handle its mail, and where, for our list of
      sub-processors.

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

Funders too small for a server of their own share one install: one server,
one database, one backup bucket and one mail relay package, with each funder
as an organisation of its own. Fairfold keeps organisations apart in the
database itself (every table is filtered by organisation, below the API), so
one funder never sees another's records; what they share is the server, the
host names and the sender address.

- Start small. The first funder to sign gets the same server as an own-server
  client (step 1), set up under the shared names below, and it is resized as
  others join. So nothing is bought before somebody signs.
- Set `TPS_BACKUP_TIERS=daily` in `fairfold.env` before the first backup.
  Every snapshot then goes after 35 days, which is what the agreement's
  Shared hosting schedule promises. A lock already set cannot be shortened.
- While there is only one funder, leaving is
  [When a client leaves](#when-a-client-leaves), and moving to a server of its
  own is [a change of host names](#moving-a-client-to-its-own-domain). Once
  others have joined, follow our written plan for removing one: rehearse it on
  a restored backup first, since there is no command for it yet.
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
  say how long its data stays there after it leaves (30 days, then 35 more in
  backups) and that its users are removed from the team at once.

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
   once its relay or ours may send for it. Ours needs the domain registered and
   its DNS records made first
   ([Mail through iridis mailRelay](#mail-through-iridis-mailrelay)).
5. Remove our two DNS records a month later.

## When a client leaves

1. Agree the date and what the client takes: usually an export of its data
   and, if it will self-host, the escrowed secrets and backup keys for its
   install.
2. Take a last backup and run a last restore drill.
3. Hand over what was agreed, through a channel the agreement names.
4. Stop the server and delete it. Remove the DNS records and the server's
   monitoring, and close its mail relay package, so whoever is given the IP
   address next cannot send as the client.
5. The backup bucket's object lock keeps snapshots until their retention
   ends. Keep the bucket, and its keys in escrow, until the last snapshot
   expires or the agreement says to delete it sooner, and note the date in
   the client's file.

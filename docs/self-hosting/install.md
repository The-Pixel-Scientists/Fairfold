# Install Fairfold on your own server

This guide takes a Linux server with Docker to a working Fairfold on your
own domain, from the signed release images, in under an hour. You end with
the staff console and the applicant portal on your host names, a Let's
Encrypt certificate, email through your own mail relay, and your first
organisation with its administrator invited.

It uses the Compose kit in `infra/compose/selfhost/` and its script,
`./fairfold`. To run Fairfold on Kubernetes instead, see
[Kubernetes](kubernetes.md); on Google Cloud, see [Google Cloud](google-cloud.md).
To try Fairfold on your own computer with demo data, see the
[quickstart](quickstart.md): that is a development stack, not an install.

Every command block says which shell it is for. On the server that is Bash.

## What you need

| You need                    | Details                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A Linux server              | 64-bit x86, 4 GB of memory or more (the virus scanner alone needs over 1 GB), 40 GB of disk, Ubuntu 24.04 or Debian 13. It runs nothing else on ports 80 and 443   |
| Docker Engine with Compose  | Docker Engine 28 or later with the Compose plugin (`docker compose`)                                                                                               |
| cosign                      | Version 3 or later, the version the releases are signed with, to check each image's signature before it runs                                                       |
| Two host names              | One for the staff console and one for the applicant portal, such as `grants.example.org` and `apply.example.org`, each with a DNS record pointing at the server    |
| A mail relay                | Any SMTP service that offers STARTTLS or TLS and may send from your domain, such as your Microsoft 365 or Google Workspace relay, or a transactional mail provider |
| An email address for alerts | Let's Encrypt writes to it before a certificate expires                                                                                                            |
| For backups, later          | An S3-compatible bucket with object lock at another provider, and `age` on a second machine. See [Backups and restores](backup-and-restore.md)                     |

Fairfold has no licence fee and no call home. The images come from this
repository's public packages, `ghcr.io/the-pixel-scientists/fairfold`.

## 1. Prepare the server

Bash, on the server, as a user in the `docker` group (not root):

```bash
docker --version
docker compose version
cosign version
openssl version
```

If cosign is missing, install it from its signed release, checking its
checksum ([Sigstore's guide](https://docs.sigstore.dev/cosign/system_config/installation/)).
For example, on x86 Linux:

```bash
version=3.1.3
curl --fail --location --remote-name "https://github.com/sigstore/cosign/releases/download/v$version/cosign-linux-amd64"
curl --fail --location --remote-name "https://github.com/sigstore/cosign/releases/download/v$version/cosign_checksums.txt"
grep ' cosign-linux-amd64$' cosign_checksums.txt | sha256sum --check
sudo install -m 0755 cosign-linux-amd64 /usr/local/bin/cosign
```

If Docker is missing, install Docker Engine from Docker's own package
repository, not your distribution's older package
([Docker's guide for Ubuntu](https://docs.docker.com/engine/install/ubuntu/),
[for Debian](https://docs.docker.com/engine/install/debian/)). Then add your
user to the `docker` group and sign in again, so the group takes effect:

```bash
sudo usermod -aG docker "$USER"
```

Open ports 80 and 443 to the internet in the server's firewall, and nothing
else but SSH. Port 80 only redirects to HTTPS and answers Let's Encrypt.

## 2. Get the kit

Pick the release you are installing from the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases),
such as `v1.2.4`, and fetch the kit at that tag.

Bash, on the server:

```bash
sudo mkdir -p /opt/fairfold && sudo chown "$USER": /opt/fairfold
git clone --depth 1 --branch v1.2.4 https://github.com/The-Pixel-Scientists/Fairfold.git /opt/fairfold/release
cd /opt/fairfold/release/infra/compose/selfhost
./fairfold install
```

`install` makes the random secrets in `secrets/`, each in its own file only
you can read, and copies `fairfold.env.example` to `fairfold.env`. It also
makes a certificate for the database there
([The database connection](#the-database-connection)). It never replaces a
secret.

**Copy `secrets/` somewhere safe now**, away from the server, such as your
password manager or an encrypted USB key kept in a safe. Without
`auth_secret` and `subject_kek`, a restored database cannot be read. Add
`fairfold.env` once it is filled in, and copy both again when they change: a
new server needs them before it can restore a backup.

## 3. Fill in your settings

Open `fairfold.env` and set at least:

| Setting            | Example                                            |
| ------------------ | -------------------------------------------------- |
| `TPS_CONSOLE_HOST` | `grants.example.org`                               |
| `TPS_PORTAL_HOST`  | `apply.example.org`                                |
| `TPS_SMTP_HOST`    | `smtp.office365.com`                               |
| `TPS_SMTP_PORT`    | `587`                                              |
| `TPS_SMTP_TLS`     | `starttls` (or `tls` for port 465)                 |
| `TPS_SMTP_FROM`    | `grants@example.org`                               |
| `TPS_SMTP_USER`    | The relay's login, if it needs one, or leave empty |

Some relays let a server in by its IP address and have no login. Register the
server's address with the relay, leave `TPS_SMTP_USER` empty and make no
password file. If the relay needs a login, put its password in a file of its
own.

Bash, on the server:

```bash
read -rs -p 'Mail relay password: ' password && printf '%s' "$password" > secrets/smtp_password && unset password
chmod 600 secrets/smtp_password
```

Some relays take bulk mail on a host of their own, apart from sign-in
codes and notices. Postmark is one: its Broadcast stream has its own SMTP
host and its own SMTP token. Set `TPS_SMTP_MAILING_HOST` to that host and
mailings from Communications go there, on the same port and TLS, while
everything else goes to `TPS_SMTP_HOST`. If the mailing relay has a login of
its own, set `TPS_SMTP_MAILING_USER` and put its password in
`secrets/smtp_mailing_password` the same way; without one, the main login is
used.

Mail always leaves encrypted: `./fairfold` refuses a relay without STARTTLS
or TLS. If your relay's certificate comes from your own certificate
authority, set `TPS_EXTRA_CA_FILE` to that authority's certificate.

## 4. Verify and pin the release images

Bash, on the server:

```bash
./fairfold pull --version v1.2.4
```

For each of the five images (api, console, portal, backup and edge) this
pulls the tag, then checks with cosign that its digest was signed by this
repository's release workflow for exactly that tag and carries its SBOM.
Only then does it write the digest into `fairfold.env`. From then on every
container runs that digest, never a tag, so nothing changes under you until
you upgrade.

Pick a release from the [releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases)
whose notes do not begin "This release has no published images". A few
early pre-releases (v0.4.0, v0.5.0 and v0.7.0 to v0.9.0) have no images,
because their release run failed; `pull` cannot fetch them.

If any check fails, nothing is pinned. Do not work around it: tell us
(see `SECURITY.md`).

## 5. Get a certificate and start

Both DNS records must point at the server first.

Bash, on the server:

```bash
./fairfold certificate letsencrypt --email it@example.org
```

This starts Fairfold with a temporary self-signed certificate, asks Let's
Encrypt for one certificate naming every host name (answering its challenge
on port 80), installs it and restarts the proxy. The first start takes a few
minutes: it creates the database, runs every migration and loads the virus
scanner's signatures.

To use a certificate of your own instead, put the full chain and key in
`certs/fullchain.pem` and `certs/privkey.pem` (or name them with
`TPS_CERTIFICATE_FILE` and `TPS_CERTIFICATE_KEY_FILE`), then run
`./fairfold up`.

Let's Encrypt certificates last 90 days. Renew from cron, daily. (With a
certificate of your own, the line does nothing and you renew it yourself.) The log
goes in `/opt/fairfold`, which is yours: cron runs the line as you, and a
line whose log it cannot open never runs at all. Renewing only checks the
certificate and restarts the proxy when it changes; it starts nothing that
is stopped.

Bash, on the server (`crontab -e`, one line):

```bash
17 4 * * * cd /opt/fairfold/release/infra/compose/selfhost && ./fairfold certificate renew >> /opt/fairfold/renew.log 2>&1
```

Check it is running.

Bash, on the server:

```bash
./fairfold status
```

Every service should be `running`, the one-off jobs `exited`, and the API
`ready`. Open `https://grants.example.org` in a browser: the page should
load with a valid certificate and no warning.

## 6. Check the mail relay

Send yourself one message through the relay before you invite anyone.

Bash, on the server:

```bash
./fairfold mail-test --to you@example.org
```

It uses the same settings and mail client as every invitation and decision
email. If the relay refuses, it says so with a short code, such as
`rejected` or `tls_failed`, and you can fix `fairfold.env` and try again.
Check the message arrives, and is not in junk: if it is, set up SPF, DKIM
and DMARC for the sender's domain with your mail provider.

## 7. Create your first organisation

Each funder using the installation is an organisation, with its own address
under each host name. Create the first and invite its administrator.

Bash, on the server:

```bash
./fairfold first-run --slug harbour-trust --name "Harbour Trust" \
  --admin-email alex@harbourtrust.org.uk --modules grants,crm,forms
```

- `--slug` is the short name in its addresses, such as
  `https://grants.example.org/harbour-trust`.
- `--modules` lists the tools to switch on. No tool is on unless you list
  it; the command names every tool it knows if you give one it does not.
  Administrators can switch tools on and off later in the console.

The administrator gets an invitation email with a link that works once. They
set a password and an authenticator app, then invite their own team from
**Settings › Team**. Everything else, including the organisation's terms,
roles, stages and branding, is set in the console: see the
[administrator guide](../admin/README.md).

The command sends the administrator a short mail check first, and stops
with nothing created if the relay refuses it. If the relay accepts the check
but then refuses the invitation, the command says the administrator has not
been invited, and the organisation exists without one. The same goes if the
email never arrives, or the link runs out after 7 days unused. Send another:

```bash
./fairfold invite-admin --slug harbour-trust --admin-email alex@harbourtrust.org.uk
```

It works only while the organisation has no active administrator, revokes
any first invitation still waiting, and changes nothing if the relay refuses
the new one. Once an administrator is in, they invite everyone else from
**Settings › Team**.

That is the install done. Next:

1. Set up [backups](backup-and-restore.md) and run a restore drill. Do this
   before anyone enters real data.
2. Work through the [hardening checklist](hardening.md).
3. Read [Upgrades](upgrade.md) before the next release.
4. Have the administrator set up a
   [first programme and round](../admin/first-round.md), so applicants have
   something to apply to.

## Everyday commands

Bash, on the server, in the kit folder:

| Command                               | What it does                                               |
| ------------------------------------- | ---------------------------------------------------------- |
| `./fairfold status`                   | Each service's state, and whether the API is ready         |
| `./fairfold check`                    | The checks below, for monitoring                           |
| `./fairfold compose logs api`         | The API's log; any Compose command works after `compose`   |
| `./fairfold create-tenant ...`        | Another organisation, with the same options as `first-run` |
| `./fairfold invite-admin ...`         | A first administrator again, for an organisation with none |
| `./fairfold backup`                   | An off-site backup now                                     |
| `./fairfold restore-drill ...`        | A timed restore into a throwaway database                  |
| `./fairfold restore ...`              | Restore a backup for real, database and files              |
| `./fairfold certificate database`     | A new certificate for the connections to the database      |
| `./fairfold upgrade --version vX.Y.Z` | Back up, verify, migrate and restart on a new release      |
| `./fairfold down`                     | Stop everything. The data stays in Docker volumes          |

Always go through `./fairfold`, not `docker compose` directly: the script
hands Compose the secrets, which never sit in a file Compose reads.

## Keep an eye on it

`./fairfold check` checks that every service is running and healthy, the
API is ready, the certificate has more than 14 days left, so has the
database's, every connection to the database is encrypted, the last backup
finished within 26 hours, a restore drill has run in the last three months,
and the kit's and Docker's disks are under 85% full. It prints one line per
check and exits 1 if any fails. Change a limit with `--certificate-days`,
`--backup-hours` or `--disk-percent`; `--skip-backup` leaves out the two
backup checks while you have none set up.

Run it from cron with `--quiet`, which prints only failures, so cron mails
you only when something is wrong (set `MAILTO` at the top of the crontab
to an address the server can send to).

Bash, on the server (`crontab -e`, one line):

```bash
*/15 * * * * cd /opt/fairfold/release/infra/compose/selfhost && ./fairfold check --quiet
```

It sees what the server sees. Add an outside check too, such as an uptime
service that loads both host names every few minutes, so you hear when the
whole server is down.

## What runs

| Container           | What it is                                                                     |
| ------------------- | ------------------------------------------------------------------------------ |
| `proxy`             | nginx (the `edge` image): TLS, HSTS, rate limits, the only thing on 80 and 443 |
| `console`, `portal` | The two web apps' servers                                                      |
| `embed`             | Only with `TPS_EMBED_HOST`: serves forms shown on other websites               |
| `api`               | The API                                                                        |
| `worker`            | Background jobs, such as decision emails and scheduled reminders               |
| `migrate`           | Runs the database roles script and every pending migration, then exits         |
| `postgres`          | PostgreSQL 16, with data checksums, in the `postgres-data` volume              |
| `seaweedfs`         | S3-compatible storage for uploaded files, in the `seaweedfs-data` volume       |
| `storage-bucket`    | Makes the files bucket, then exits                                             |
| `clamd`             | The virus scanner. Every upload is scanned before it is stored                 |
| `freshclam`         | Keeps the scanner's signatures current; it never sees an upload                |
| `egress`            | Only with `TPS_EGRESS_PROXY=on`: the one way out, to the hosts you list        |

The database, storage and scanner sit on internal networks with no way out.
The API and worker reach the internet for mail, the breached-password check
and whatever an organisation connects, such as a webhook; the backup job
reaches its bucket. To limit them to a list of hosts, see
[Choose which hosts Fairfold may call](#choose-which-hosts-fairfold-may-call).

## Where things are kept

| Where                          | What                                                     |
| ------------------------------ | -------------------------------------------------------- |
| `fairfold.env`                 | Settings and the pinned image digests. Not secret        |
| `secrets/`                     | Every secret, mode 600. Keep a copy away from the server |
| `certs/`, `letsencrypt/`       | The certificate and Let's Encrypt's account              |
| Docker volume `postgres-data`  | The database                                             |
| Docker volume `seaweedfs-data` | Uploaded files                                           |

## The database connection

Every connection to the bundled database is encrypted with TLS, and
everything that connects checks it is talking to this install's database
before it sends a password. The database refuses a connection without TLS,
even from inside the server. There is nothing to set.

`./fairfold install` makes the certificate and its key,
`secrets/database_certificate` and `secrets/database_key`. It is signed by
itself, names the database's containers and nothing else, and lasts ten
years. It has nothing to do with the certificate visitors see, and nobody
outside the server ever meets it. Only the database's containers are given
the key.

`./fairfold check` says whether the certificate is running out and whether
the database still turns plain connections away. To replace it, for example
because someone has seen the key, run this. The database, API and worker
restart, which takes the site down for under a minute.

Bash, on the server:

```bash
./fairfold certificate database
```

Losing these two files loses no data, unlike the rest of `secrets/`: the same
command makes new ones.

**A database somewhere else.** The kit always runs its own. To use a managed
PostgreSQL, or a server of your own, install with [Kubernetes](kubernetes.md)
or [Google Cloud](google-cloud.md): both check the database's certificate
against an authority you give them (`database.ca` in the Helm chart, the
database root's `ca_certificate` on Google Cloud).

## Choose which hosts Fairfold may call

The API, the worker and the backup job can reach any public address over
HTTPS, because organisations connect services of their own choosing. If your
policies ask for a list of allowed hosts, turn on the kit's outgoing proxy.
It is off by default.

With it on, no container has a way out of the server except the two proxies:
`proxy`, which visitors come in through, and `egress`. Everything that calls
out asks `egress`, which connects to the hosts you list and refuses the rest.
What passes through is encrypted from end to end, so it reads none of it and
holds no secret.

1. In `fairfold.env`, turn it on and list the hosts, separated by spaces:

   ```bash
   TPS_EGRESS_PROXY=on
   TPS_EGRESS_ALLOW="hooks.example.org login.microsoftonline.com *.example.net db.example.org:5432"
   ```

   Give a port after a colon when it is not 443. `*.example.net` means every
   name under `example.net`, and not `example.net` itself. An IP address
   cannot go on the list, because every connection checks a certificate and a
   certificate names a host.

2. Start it.

   Bash, on the server:

   ```bash
   ./fairfold up
   ./fairfold mail-test --to you@example.org
   ```

You do not list your mail relay, the backup bucket, the breached-password
check or the virus signatures. The proxy takes those from the settings you
already have, so turning it on stops none of them. If you change the mail relay
or the backup bucket later, `./fairfold mail-test` and `./fairfold backup` pass
the new address to the proxy first. The running services take it at the next
`./fairfold up`.

Add a host for each of these an organisation uses:

| What they use                                                    | Hosts to list                                                                                                                                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Single sign-on](../admin/single-sign-on.md) with OpenID Connect | The provider's host and any other its discovery document names: `login.microsoftonline.com` for Microsoft Entra ID; `accounts.google.com`, `oauth2.googleapis.com` and `www.googleapis.com` for Google |
| Webhooks, in Integrations                                        | The host of each webhook's address                                                                                                                                                                     |
| Sanctions screening, in Due Diligence                            | `sanctionslist.fcdo.gov.uk`, or the host of the address you set |
| Scottish and Northern Irish charity registers, in Due Diligence  | `www.oscr.org.uk`, `www.charitycommissionni.org.uk` |
| Companies House and Charity Commission checks, in Due Diligence  | `api.company-information.service.gov.uk`, `api.charitycommission.gov.uk`                                                                                                                               |
| [An accounts package](../admin/accounts-package.md), in Payments | `identity.xero.com` and `api.xero.com` for Xero; `oauth.platform.intuit.com` and `quickbooks.api.intuit.com` for QuickBooks Online, with `sandbox-quickbooks.api.intuit.com` for a test company; `api.intacct.com` for Sage Intacct                                                                                                                                                        |
| [Mailchimp](../admin/mailing-service.md), in Communications | `<data centre>.api.mailchimp.com`, where the data centre is the last part of the organisation's API key, such as `us21.api.mailchimp.com` |
| [Payment services](../admin/fundraising.md), in Fundraising      | `api.stripe.com` for Stripe; `api-m.paypal.com` for PayPal; `api.gocardless.com` for GoCardless. Test accounts use `api-m.sandbox.paypal.com` and `api-sandbox.gocardless.com`                         |
| A nightly copy to a warehouse of their own                       | The PostgreSQL server with its port, such as `db.example.org:5432`; or `bigquery.googleapis.com` and `oauth2.googleapis.com`                                                                           |

Checking that an organisation owns a sign-in domain needs no entry: `egress`
looks up that one kind of DNS record itself. SAML sign-in needs none either,
because it goes through the person's browser.

**When a call is refused,** the screens for webhooks and warehouse copies say
this server may not connect there. You see each refusal in the log, with the
host and port and nothing about what was sent.

Bash, on the server:

```bash
./fairfold compose logs egress | grep refused
```

Two things do not use the proxy, because they run on the server and not in
Fairfold: `./fairfold pull`, which fetches images, and `./fairfold certificate
letsencrypt`. To turn the proxy off, set `TPS_EGRESS_PROXY=off` and run
`./fairfold up`.

This is the way out of Fairfold's containers. It does not limit the server
itself, which is your firewall's job. On Kubernetes, use the chart's network
policies ([Kubernetes](kubernetes.md)).

## Sanctions screening

Due Diligence compares names with the UK Sanctions List once the worker can
download it. Until then every screening says "No list loaded".

1. Open [The UK Sanctions List](https://www.gov.uk/government/publications/the-uk-sanctions-list)
   on GOV.UK and copy the link to the CSV file. On 30 December 2026 it was
   `https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv`.
2. Set it as `TPS_SANCTIONS_LIST_URL` in `fairfold.env`. With the outgoing proxy
   on, [allow its host](#choose-which-hosts-fairfold-may-call) too. Then run
   `./fairfold up`.
3. The worker downloads the list every morning at 06:15, UK time. After that,
   open an organisation in CRM and choose **Screen now**. "No list loaded" has
   gone once the list is in.

If it is still there the next day, see
[why the job failed](#find-out-why-a-job-failed): the queue is
`assure.sanctions_list_refresh`. On Kubernetes, the setting is
`publicLists.sanctionsList`. [What screening does and does not
do](../../modules/assure/docs/sanctions-screening.md) is worth reading before
anyone relies on it.

## Charity and company lookups

Due Diligence can look an organisation up at the Charity Commission for
England and Wales and at Companies House. Each needs a free key of your own,
and stays "Not set up" until it has one.

1. For the Charity Commission, sign up at its
   [API portal](https://api-portal.charitycommission.gov.uk/), subscribe to the
   Register of Charities API and copy the primary key.
2. For Companies House, sign in to its
   [developer hub](https://developer.company-information.service.gov.uk/), add an
   application for the **live** environment, and create a REST API key in it. A
   test application does not reach the real register.
3. Put each key in a file of its own. Press Enter on its own to leave a
   register off.

   Bash, on the server:

   ```bash
   touch secrets/charity_commission_key secrets/companies_house_key
   chmod 600 secrets/charity_commission_key secrets/companies_house_key
   read -rs -p 'Charity Commission key: ' key && printf '%s' "$key" > secrets/charity_commission_key && unset key
   read -rs -p 'Companies House key: ' key && printf '%s' "$key" > secrets/companies_house_key && unset key
   ./fairfold up
   ```

4. In Due Diligence, open an organisation whose record holds its charity or
   company number, and choose **Look up**.

With the outgoing proxy on, [allow both hosts](#choose-which-hosts-fairfold-may-call)
first.

A new key can take a couple of minutes to work. Until it does, nothing comes
back and the page says the refresh is taking longer than expected, so wait and
try again. If it goes on, see
[why the job failed](#find-out-why-a-job-failed). Companies House also refuses
some cloud networks, whatever key they send, with a 403.

To replace a key, write the new one to the same file and run
`./fairfold compose up --detach --force-recreate api worker`. On Kubernetes, put
each key in a Secret under `value` and name them in
`secrets.charityCommissionKey` and `secrets.companiesHouseKey`.

The Scottish and Northern Irish registers need no key. The worker downloads each
one every morning at 06:30, UK time, once `fairfold.env` gives its address:

```bash
TPS_OSCR_REGISTER_URL=https://www.oscr.org.uk/download/charity-register
TPS_CCNI_REGISTER_URL='https://www.charitycommissionni.org.uk/api/charity-search/exportSearchResultsToCsv/?pageNumber=1&include=Linked&include=Removed'
```

Check the first on
[OSCR's download page](https://www.oscr.org.uk/about-charities/search-the-register/download-the-scottish-charity-register/),
where you accept its terms, and the second against the download on
[CCNI's search page](https://www.charitycommissionni.org.uk/charity-search/).
Run `./fairfold up` after a change. On Kubernetes they are
`publicLists.oscrRegister` and `publicLists.ccniRegister`.
[Registry lookups](../../modules/assure/docs/registry-lookups.md#set-up-the-scottish-and-northern-irish-registers)
says what a file must hold, and how to add charities that have left the Scottish
register.

## Forms on other websites

Organisations can show a published form inside a page of their own website.
This is off until you give it a host name, and nothing extra runs while it is
off.

**Use a different domain from the other two**, such as `forms.example.net`
beside `grants.example.org`. This page is the one part of Fairfold that other
websites may show, and a browser keeps it apart from people's sign-ins only
when it is on another domain: `forms.example.org` would count as the same site
as `grants.example.org`. `./fairfold` refuses a host on the same domain, and
so does the API.

1. Add a DNS record for the host name, pointing at this server.
2. Set `TPS_EMBED_HOST` in `fairfold.env`, such as
   `TPS_EMBED_HOST=forms.example.net`.
3. Get a certificate that names it, and start it.

   Bash, on the server:

   ```bash
   ./fairfold certificate letsencrypt --email it@example.org
   ./fairfold up
   ```

   With a certificate of your own, add the name to it and run `./fairfold up`.
   If the host has a separate certificate, name its files with
   `TPS_EMBED_CERTIFICATE_FILE` and `TPS_EMBED_CERTIFICATE_KEY_FILE`.

4. Check it with `./fairfold check`, which also says if the certificate leaves
   the host out.

Nothing is shown anywhere yet. Each organisation's administrator lists the
websites that may show its forms, and staff copy the code from the form
([Show a form on your own website](../../modules/forms/docs/embedding.md)).

The host answers for public forms and nothing else. It has no sign-in, sets no
cookie, and removes any that arrives. To turn it off, clear `TPS_EMBED_HOST`
and run `./fairfold up`: pages that show a form then show an empty box.

## SAML single sign-on

Organisations can always sign their staff in through an OpenID Connect
provider. Letting them add a **SAML** provider is up to you, and off by
default, because nobody independent has reviewed Fairfold's SAML sign-in yet.
It follows a strict set of rules
([ADR 0010](../adr/0010-authentication-security-rules.md)), each with a test,
but SAML has a poor record across the industry, and a mistake there lets
someone sign in as somebody else. Turn it on if an organisation's provider
speaks nothing else. Microsoft Entra ID, Google Workspace, Okta and recent
versions of AD FS all speak OpenID Connect too.

1. Set `TPS_AUTH_SAML=on` in `fairfold.env`, then run `./fairfold up`. On
   Kubernetes, set `api.saml: true`.
2. An administrator adds the provider under **Settings**, **Single sign-on**
   ([the guide](../admin/single-sign-on.md#add-a-saml-provider)).

To turn it off, set `off` and run `./fairfold up` again. SAML sign-in stops
at once. The saved providers stay, and their administrators see that nobody
can sign in through them. Sessions already open carry on until they end.

## Behind another proxy

The kit's proxy expects visitors to reach it directly, or through something
that passes TLS through untouched. If a load balancer, CDN or proxy of your
own ends TLS in front of it instead:

- **Tell the kit which addresses it is.** Set `TPS_TRUSTED_PROXIES` in
  `fairfold.env` to the front proxy's addresses or CIDR ranges, separated by
  spaces, then `./fairfold up`. The kit's proxy then takes each visitor's
  address from the `X-Forwarded-For` header the front proxy sends, so the
  per-visitor rate limits work. Without it, every visitor shares the front
  proxy's address and one busy office can lock out the rest. List only
  machines you control: anything at a listed address can claim to be any
  visitor.
- **Send the original host name, both in the request and in TLS.** The front
  proxy connects to this one over HTTPS and must keep the `Host` header and
  set the TLS server name (SNI) to the same host name, or the kit's proxy
  answers `421 Misdirected Request`. In Caddy, for example:

  ```caddy
  console.example.org, apply.example.org {
    reverse_proxy https://kit-server.internal {
      header_up Host {http.request.host}
      transport http {
        tls_server_name {http.request.host}
      }
    }
  }
  ```

- **Keep the certificate on the kit's proxy valid** for every host name, as
  the front proxy should check it. `./fairfold certificate letsencrypt` needs
  port 80 passed through for its challenges; otherwise use your own
  certificate.

## If something goes wrong

- **`./fairfold up` stops at `migrate`.** Read `./fairfold compose logs migrate`.
  Nothing else restarted.
- **The API is not ready.** `./fairfold compose logs api` names every setting
  it refuses, one per line.
- **The API says it cannot check the database's certificate.** The files in
  `secrets/` and the running database do not match, usually because the
  folder was copied without `database_certificate` or `database_key`. Run
  `./fairfold certificate database`.
- **A webhook, sign-in provider or register check stopped working when the
  outgoing proxy came on.** Its host is not on `TPS_EGRESS_ALLOW`:
  `./fairfold compose logs egress` names it.
- **Let's Encrypt fails.** Check both DNS records point at this server and
  port 80 reaches it from the internet.
- **Uploads say we cannot check files at the moment.** The scanner is still
  loading (about a minute after a start) or short of memory. If they say the
  file could not be checked, the scanner is running and could not read that
  file, often because it has a password.
- **An export, a board pack, a report file or an erasure failed.** The page
  says so and gives no reason. The worker's log has it, on a line that says
  `A job recorded a failure.` or `A job failed.` See the next section.

### Find out why a job failed

Bash, on the server:

```bash
./fairfold compose logs --since 24h worker | grep '"level":"error"'
```

Each line gives the `queue`, the `requestId`, a `code` and, where something
broke, the kind of error and what caused it under `err`. It never holds a name, an answer, or the
words of a query, so you can send a line to whoever helps you. Look at `err`
and its `cause`, the full disk first:

| The line says | What it means | What to do |
| --- | --- | --- |
| `Storage refused a write with status 500` (or `507`) | The file store could not keep the file. Its disk is usually full | `df -h` on the server, or the store's own console if yours is elsewhere. Make room, then ask for the export again |
| `Storage refused a write with status 403` | The file store does not accept the key it was given | Check the storage keys. If you changed them, `./fairfold up` starts the store with the new ones |
| `Storage could not be reached` | The file store is stopped, or its address is wrong | `./fairfold status`, then `./fairfold compose logs seaweedfs` |
| `The output was not scanned clean` | The virus scanner refused the file, or was not ready | `./fairfold compose logs clamd`. It needs about a minute after a start, and over 1 GB of memory |
| `database error 53100` | The database's disk is full | Make room before anything else: nothing can be saved until you do |
| `database error 57014` or `55P03` | The database took too long, or another change held the record | Ask again at a quieter time |
| Any other `database error`, or a `type` such as `TypeError` | A fault in Fairfold | [Tell us](https://github.com/The-Pixel-Scientists/Fairfold/issues), with the line and the version at the foot of any page |

A line that says `A job refused what it was asked` has no `err`, because
nothing broke. Its `code` says why:

- `precondition_failed`: whoever asked has left, or no longer has the role for
  it. An erasure is also refused for someone who still has an account with a
  role here, or whose record is on hold. A file is refused when what it covers
  changed after it was asked for.
- `not_found`: the person, the saved view or the template is no longer there.
- `not_allowed` or `module_off`: for a publication, whoever asked no longer has
  the role for it, or Reporting is switched off.

A failed export or erasure is not tried again by itself, and changed
nothing. Ask for it again once the cause is fixed.

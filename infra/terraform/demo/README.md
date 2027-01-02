# The hosted demo cell

The managed cell's roots (`infra/terraform/gcp/`), applied as `staging` in
the `uk` cell of one Google Cloud project, in their demo layout, for showing
the product on synthetic data that is wiped routinely. It runs the same
signed release images on Cloud Run and Cloud SQL that staging will, but none
of the parts that exist for resilience or for traffic at scale:

- No load balancer or Cloud Armor. The console and portal are each one
  Cloud Run service, on its own `run.app` address or on a host name of
  yours through Cloud Run's domain mapping, which issues the certificate.
- It runs in Belgium (`europe-west1`), not London: Cloud Run maps domains
  only in some regions, and `europe-west2` is not one. Only synthetic data
  goes there. The release registry stays in London.
- No separate API or worker. Each service runs the API beside its web
  server, which forwards `/api/` to it (`scripts/web-server.ts`,
  `--front-end`); the console's runs the worker too. Each runs at most one
  instance, and none when nobody is using it.
- No Cloud NAT, unless the scanner is on. Only database traffic goes through
  the VPC; mail and Google's APIs leave through Cloud Run's own egress.
- No virus scanner until [you turn it on](#what-you-can-turn-on). Until then
  the demo says that files cannot be added because it has no scanner
  (`TPS_SCANNER=off`, [ADR 0094](../../../docs/adr/0094-running-with-no-virus-scanner.md)).
  The seed's own documents still open: each is a page naming the document.
- A small shared-processor database, `db-g1-small`, in one zone, with no
  backups. The smallest, `db-f1-micro`, turned visitors away ([#1019](https://github.com/The-Pixel-Scientists/Fairfold/issues/1019)).
- One person is its operator: a project outside an organisation has no
  Cloud Identity groups. The backup and monitoring roots are not applied.

Everything in [the known gaps](../../../docs/demo/mvp1-known-gaps.md)
applies. Put no real personal data in it.

## What it costs

Estimates in pounds a month for `europe-west1`, before tax, from Google's
list prices in December 2026. Check them against the billing report after
the first week.

| What                                                         | Running | Paused  |
| ------------------------------------------------------------ | ------- | ------- |
| Cloud SQL, `db-g1-small`, zonal, 10 GB SSD, no backups       | £20     | £2      |
| Secret Manager, 15 secrets                                   | £1      | £1      |
| Cloud Run, while people use it (mostly within the free tier) | pennies | £0      |
| Registry, state bucket, logs, Cloud Build, Cloud Scheduler   | pennies | pennies |
| **Total**                                                    | **£21** | **£3**  |

Both services are billed only while they answer somebody
([ADR 0101](../../../docs/adr/0101-a-demo-that-starts-quickly.md)). `cell.sh
pause` stops the database between demos and keeps its data; `cell.sh resume`
starts it again in a few minutes. A paused demo answers with an error page.

Once the demo is open, Cloud Scheduler asks both for something every five
minutes, so that Cloud Run keeps an instance of each. That is free: an instance
nobody is using is not billed, the requests stay in Cloud Run's free tier, and
a billing account's first three scheduled jobs cost nothing. Cloud Run may
still stop an instance that only these requests keep. Whoever comes next then
waits while one starts.

The worker pays for this. It runs beside the console's API and gets a
processor only while the console is answering a request, so an email or an
export asked for as somebody leaves can wait for the next visitor or the next
five-minute request. In a trial with the worker stopped between requests, a
board pack that takes 2 seconds took 12.

## What you can turn on

Two things cost money each month and are off until you run their step.
`cell.sh costs` says which are on. Each step first takes back the images the
last release put there, as `follow` does, shows what it will change and asks
before it does, and lasts through later releases until you turn it off.

| Step                     | What you get                                         | About, a month |
| ------------------------ | ---------------------------------------------------- | -------------- |
| `cell.sh scanner on`     | People can add files, each checked for viruses       | £16            |
| `cell.sh console always` | Google promises to keep the console's instance ready | £25            |

`cell.sh scanner off` and `cell.sh console off` undo them.

The scanner is a small machine (`e2-small`, about £11), its disk, and the NAT
it downloads virus signatures through (about £4). It takes about five minutes
to be ready, and until then a file is refused as not checked. With
`export TPS_DEMO_SCANNER_SPOT=true` before the step, it is a Spot machine for
about £10 in all, which Google may stop at any time; run `scanner on` again
to start it. Turning the scanner off deletes the machine, its disk, its
address and the NAT, and keeps the files people added, which cannot be opened
until a scanner is back.

## Who does what

`cell.sh` runs each step from Cloud Shell, signed in as the project's owner.
Run them in this order, from a clone of the repository at the branch you
are deploying:

```sh
export TF_VAR_project=<project id>
bash infra/terraform/demo/cell.sh tools
bash infra/terraform/demo/cell.sh state
bash infra/terraform/demo/cell.sh release
```

These three cost nothing to speak of. Then, in the repository's settings on
GitHub, the repository owner:

1. Adds the repository variables `release` printed, leaving
   `TPS_DEMO_PROMOTE` unset for now.
2. Makes the environment `release`, limited to tags `v*.*.*`, and the
   environment `demo`, limited to the same tags, with the variables
   `release` printed for it.
3. Pushes the release tag, `v0.2.0`. The release workflow builds, scans,
   signs and pushes the images. The staging promotion stays off
   (`TPS_STAGING_PROMOTE`): it cannot promote into the demo layout, which
   has no api service or worker pool.

Then, back in Cloud Shell, the steps that cost money:

```sh
bash infra/terraform/demo/cell.sh network
bash infra/terraform/demo/cell.sh database
bash infra/terraform/demo/cell.sh images
export TPS_DEMO_SMTP='{ host = "<relay>", port = 587, tls = "starttls", user = "<login>", from = "<address>" }'
bash infra/terraform/demo/cell.sh secrets
bash infra/terraform/demo/cell.sh services
```

The database step takes about 15 minutes. `services` prints the two
addresses, which answer only to the project's owner until:

```sh
bash infra/terraform/demo/cell.sh open
```

after which anyone with the addresses can reach the sign-in pages
(`close` shuts them again). Then make the funders, each with an
administrator whose email you can read:

```sh
bash infra/terraform/demo/cell.sh tenant --slug northfield --name 'Northfield Community Trust' --admin-email <address>
```

### Mail through Postmark

A Postmark server per install keeps its mail apart from your own. Add the
sending domain under Sender Signatures and put its DKIM TXT record and its
Return-Path CNAME (`pm-bounces` to `pm.mtasv.net`) at the domain's DNS host.
Postmark sends only to your verified domains until the account is approved.
Then make an SMTP token under the server's transactional stream > Settings:
its Access Key is the user and its Secret Key the password.

```sh
export TPS_DEMO_SMTP='{ host = "smtp.postmarkapp.com", port = 587, tls = "starttls", user = "<Access Key>", from = "noreply@<verified domain>" }'
bash infra/terraform/demo/cell.sh secrets    # asks for the Secret Key if none is stored
bash infra/terraform/demo/cell.sh services
```

The demo seed's people have addresses at `.example` domains. A cell never
hands those to the relay (`TPS_SMTP_SKIP_TEST_DOMAINS`), so they cost no
sends and cause no bounces.

### Mail through Google Workspace

If the organisation running the demo has Google Workspace, its SMTP relay
service needs no new provider. In the Admin console, under Apps > Google
Workspace > Gmail > Routing > SMTP relay service, add a setting with allowed
senders "Only addresses in my domains", "Require SMTP Authentication" and
"Require TLS encryption" on. Make an app password for the sending account
(it needs 2-Step Verification), then:

```sh
export TPS_DEMO_SMTP='{ host = "smtp-relay.gmail.com", port = 587, tls = "starttls", user = "<sending account>", from = "<address in the Workspace domain>" }'
bash infra/terraform/demo/cell.sh secrets    # asks for the app password if none is stored
bash infra/terraform/demo/cell.sh services
bash infra/terraform/demo/cell.sh mail-test --to <your address>
```

If the secret already holds a password, such as a placeholder, `secrets`
keeps it: add the app password as a new version of
`tps-staging-uk-smtp-password` instead (`gcloud secrets versions add`). The
services read it when an instance starts, so it applies once the demo has
been quiet long enough to stop, or at once after
`gcloud run services update tps-staging-uk-console --region=europe-west1 --update-labels=mail=1`
(and the same for `tps-staging-uk-portal`). The `mail-test` job reads it
afresh each run. Its log says whether the relay took the message, or gives a
failure code: `auth_failed` means the account or app password is wrong, and
`connection_failed` or `timeout` that the relay could not be reached.

### A sanctions list for screening

The demo's data has a sanctions list of its own
([ADR 0100](../../../docs/adr/0100-a-made-up-sanctions-list-for-the-demo.md)):
made-up names, under a regime called "not a real regime", with matches waiting
for Hannah to review. Nothing needs setting up, and it is there again after
each reset.

To screen against the real UK Sanctions List instead, copy the CSV link from
GOV.UK's [The UK Sanctions List](https://www.gov.uk/government/publications/the-uk-sanctions-list)
page, then before the services step:

```sh
export TPS_DEMO_SANCTIONS_LIST_URL='<the CSV link>'
```

The worker downloads it each morning, and it takes the place of the made-up one
until the next reset. We do not advise it: the worker has little processor time
to read 50 MB with, and holds the whole file in memory while it does.

### The Scottish and Northern Irish charity registers

A lookup on either register reads a file the worker downloads each morning.
[Registry lookups](../../../modules/assure/docs/registry-lookups.md#set-up-the-scottish-and-northern-irish-registers)
says where the regulators publish them. Before the services step:

```sh
export TPS_DEMO_CHARITY_REGISTER_URLS='{"oscr":"<link>","oscr_former":"<link>","ccni":"<link>"}'
```

Leave out any you do not want. The worker downloads them each morning, with
the little processor time it has.

### On your own domain

Cloud Run's domain mapping is free, and Google issues and renews the
certificates. Google calls it a preview, and says some requests are slower
through it; that is fine for a demo, not for staging or production, which
keep the load balancer. Before the services step:

1. Verify the domain in [Search Console](https://search.google.com/search-console)
   with the Google account that runs `cell.sh`, by the TXT record it gives
   you at the domain's DNS host. Verifying the parent domain, such as
   `example.org`, covers every name under it.
2. Give the two names:

   ```sh
   export TPS_DEMO_DOMAINS='{ console = "console.demo.example.org", portal = "grants.demo.example.org" }'
   ```

`services` then maps them and prints the records to add, one CNAME for each
name, pointing at `ghs.googlehosted.com.`. The certificates follow within
an hour of the records resolving (Google says up to a day). If the DNS host
is Cloudflare, leave the records unproxied (grey cloud), or Google cannot
issue the certificates. With a CAA record, allow `pki.goog` and
`letsencrypt.org`.

### Wiping it

`cell.sh wipe` empties the database. Without personas it drops the database
and runs `prepare` and `migrate` again, after which the funders are made
again with `tenant`; Cloud SQL refuses the drop while a service holds a
connection, so run it once nobody has used the demo for 15 minutes.

### Persona sign-in

Once the persona work is in the release being shown, the demo can offer
one-click sign-in as the demo seed's synthetic people instead of funders
made by hand. It needs the demo seed image, which is never a release image
(ADR 0005):

```sh
bash infra/terraform/demo/cell.sh seed-image
bash infra/terraform/demo/cell.sh services
```

`services` then sets `TPS_DEMO=1` on the API, which refuses to start until
the seed has filled the database and marked it, so the first `services`
after `seed-image` runs the seed before it starts the services. The seed
fills only a database that never held a funder: `wipe` first if `tenant`
was used (or run `seed` by hand after a `wipe` that dropped the database). From then on `wipe` runs the seed's reset, and Cloud
Scheduler runs it every night at 3am UK time (`TPS_DEMO_RESET_SCHEDULE`, as
cron, changes when).

The reset drops a table at a time. One that stops part way leaves the demo
with some of its tables, and a release then fails at `migrate`, before it
reaches its own reset. Run `cell.sh wipe` first: it goes on from where the
last one stopped.

### Later releases

Once the demo has its seed image and has been seeded, set the repository
variable `TPS_DEMO_PROMOTE` to `true`. From then on pushing a tag is all a
release needs: the release workflow's `promote-demo` job, in the `demo`
environment, checks each image's signature and SBOMs, runs `migrate`, rolls
the console and portal (with the API and worker beside them) onto the
tag's digests, builds the demo seed image from the tag into the seed
image's repository, runs `demo-reset` with it, and checks that each
address in `TPS_DEMO_ADDRESSES` serves `/release.txt` naming the tag. Run
the workflow by hand from the tag to promote that tag again. It must start
from the tag, not `main`: the `demo` environment takes tags alone.

Git Bash:

```bash
gh workflow run release.yml -R The-Pixel-Scientists/Fairfold --ref v0.4.0 -f tag=v0.4.0
```

The workflow changes images that OpenTofu also holds, so before any other
step that applies the services root, take them back from the demo:

```sh
bash infra/terraform/demo/cell.sh follow
```

A release that raises the roles script's version (`ROLES_SCRIPT_VERSION` in
`packages/db/scripts/roles.ts`), as v1.2.3 did, stops at `migrate` with the demo
still on the release before. The run's summary gives two commands that run the
script from the new release. Run them in Cloud Shell, then re-run the failed job.

Without the job, roll out by hand instead:

```sh
TPS_DEMO_TAG=<tag> bash infra/terraform/demo/cell.sh images
bash infra/terraform/demo/cell.sh seed-image
bash infra/terraform/demo/cell.sh services
bash infra/terraform/demo/cell.sh wipe
```

`services` applies the new digests, then runs `prepare` and `migrate`.
`up` refuses a database whose roles are behind the image's roles script
(`ROLES_SCRIPT_VERSION` in `packages/db/scripts/roles.ts`; batch 19 takes it
to 7), which is why `prepare` always runs first.

## Taking it down

`cell.sh close` takes the demo off the internet at once and leaves the
data. The database and the state bucket have deletion protection, which a
reviewed change must turn off before they can go.

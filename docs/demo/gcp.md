# Host the demo on Google Cloud

This page puts the demo on the internet: one Compute Engine server in the
Google Cloud project `fairfold-demonstration`, running the same containers as
`pnpm stack`, with a real certificate, so anyone with the address can open the
console and the portal. It is for a demo on **synthetic data only**. Never put
real personal data on it: it has no backups, it keeps the development stack's
Mailpit and seed, and it has had no security testing.

Every command block names the shell it is for. The commands are written for
**PowerShell** on Windows. Run them one block at a time.

## Why one server, and not the Cloud Run set-up

The repository has two ways to run on Google Cloud:

| | One server (this page) | The managed set-up (`infra/terraform/gcp/`) |
| --- | --- | --- |
| What runs | `pnpm stack` on one virtual machine: PostgreSQL, the API, the worker, both apps, the proxy, file storage, ClamAV and Mailpit in containers | Cloud Run services, Cloud SQL, a load balancer with Cloud Armor, Secret Manager, Cloud Storage, monitoring and an off-site backup |
| What it needs first | A domain you can add two records to, or an sslip.io name | A signed release (v0.2.0) in the release registry, OpenTofu, an operators' Google group, a ClamAV service and an SMTP relay, none of which exist yet |
| Time to a working address | About an hour, most of it waiting for the first build | Days |
| Cost left running | About £100 a month (e2-standard-4 in London). Stopped, only the disk and the address, a few pounds a month | Several times that, with Cloud SQL, the load balancer and NAT running all the time |
| Images | Built on the server from a Git branch, tag or commit | Built once by the release pipeline, signed and promoted unchanged |

The server is the leanest route to a public demo, and it runs exactly what the
stack job in CI tests. **The demo does not need the v0.2.0 release.** Cut it
when the managed set-up is built for staging; until then the server builds its
images from the Git reference you give it.

## What you need

- The [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) on your
  PC, signed in as an owner of `fairfold-demonstration`.
- Billing switched on for the project.
- Two host names for the apps, such as `console.demo.example.org` and
  `portal.demo.example.org`, on a domain whose DNS you can change. If you have
  none, the sslip.io names in step 5 work with no DNS of your own.
- An email address for Let's Encrypt, which writes to it only if the
  certificate is about to run out and could not be renewed.
- An authenticator app on your phone, for the staff accounts.

## 1. Install the Cloud CLI and sign in

**PowerShell:**

```powershell
winget install --id Google.CloudSDK --exact
```

Close PowerShell and open it again, so it finds `gcloud`. Then:

**PowerShell:**

```powershell
gcloud auth login
gcloud config set project fairfold-demonstration
gcloud config set compute/region europe-west2
gcloud config set compute/zone europe-west2-b
```

The browser opens for the sign-in. London (`europe-west2`) keeps the server in
the UK.

## 2. Check that billing is on

**PowerShell:**

```powershell
gcloud billing projects describe fairfold-demonstration --format="value(billingEnabled)"
```

`True` means it is on. If it prints `False`, link a billing account at
[Billing for fairfold-demonstration](https://console.cloud.google.com/billing/linkedaccount?project=fairfold-demonstration),
then run the command again. A budget with an email alert, under
[Budgets and alerts](https://console.cloud.google.com/billing/budgets), stops
a forgotten server from surprising you.

## 3. Switch on the services the server uses

**PowerShell:**

```powershell
gcloud services enable compute.googleapis.com iap.googleapis.com
```

This takes a minute. Compute Engine runs the server; Identity-Aware Proxy
lets you reach it over SSH without opening port 22 to the internet.

## 4. Reserve the server's address

**PowerShell:**

```powershell
gcloud compute addresses create fairfold-demo --region=europe-west2
$Address = gcloud compute addresses describe fairfold-demo --region=europe-west2 --format="value(address)"
$Address
```

`$Address` is the server's public address for as long as you keep the
reservation, so the DNS records never need changing.

## 5. Choose the host names and point them at the address

**With your own domain** (recommended): at your DNS provider, add two A
records with the address from step 4, such as:

| Name | Type | Value |
| --- | --- | --- |
| `console.demo` | A | the address from step 4 |
| `portal.demo` | A | the address from step 4 |

Then set the names in PowerShell, with your own domain:

**PowerShell:**

```powershell
$ConsoleHost = 'console.demo.example.org'
$PortalHost = 'portal.demo.example.org'
```

**Without a domain**, sslip.io answers any name that holds an address with
that address, so there is nothing to add:

**PowerShell:**

```powershell
$Dashed = $Address -replace '\.', '-'
$ConsoleHost = "console.$Dashed.sslip.io"
$PortalHost = "portal.$Dashed.sslip.io"
```

sslip.io names are shared by everyone who uses the service, so Let's Encrypt
may refuse a certificate on a busy week. Your own domain avoids that.

Either way, check that both names reach the address before you go on. Each
command must print the address from step 4:

**PowerShell:**

```powershell
(Resolve-DnsName $ConsoleHost -Type A).IPAddress
(Resolve-DnsName $PortalHost -Type A).IPAddress
```

New records can take a few minutes to appear.

## 6. Open the firewall for the web and for SSH through Identity-Aware Proxy

**PowerShell:**

```powershell
gcloud compute networks list
```

If that lists no network called `default`, make one first:

**PowerShell:**

```powershell
gcloud compute networks create default --subnet-mode=auto
```

Then allow HTTP and HTTPS from anywhere, and SSH only from Google's
Identity-Aware Proxy range, to the server alone:

**PowerShell:**

```powershell
gcloud compute firewall-rules create fairfold-demo-web --network=default --direction=INGRESS --allow=tcp:80,tcp:443 --source-ranges=0.0.0.0/0 --target-tags=fairfold-demo
gcloud compute firewall-rules create fairfold-demo-ssh --network=default --direction=INGRESS --allow=tcp:22 --source-ranges=35.235.240.0/20 --target-tags=fairfold-demo
```

A new project's `default` network also comes with `default-allow-ssh` and
`default-allow-rdp`, which open SSH and remote desktop to the whole internet
for every server. Nothing here needs them. Delete them unless something else
in the project does:

**PowerShell:**

```powershell
gcloud compute firewall-rules delete default-allow-ssh default-allow-rdp
```

## 7. Create the server

Choose what to deploy. Until batches 16 to 18 and the demo pull request are
merged, that is the demo branch; afterwards it is `main`:

**PowerShell:**

```powershell
$Ref = 'claude/project-thread-az216x'
$Email = 'you@example.org'
curl.exe --fail --silent --show-error --location --output "$env:TEMP\fairfold-startup.sh" "https://raw.githubusercontent.com/The-Pixel-Scientists/Fairfold/$Ref/infra/demo/gcp/startup.sh"
```

Use your own email address for `$Email`. Then create the server:

**PowerShell:**

```powershell
gcloud compute instances create fairfold-demo `
  --machine-type=e2-standard-4 `
  --image-family=debian-12 --image-project=debian-cloud `
  --boot-disk-size=60GB --boot-disk-type=pd-balanced `
  --address=$Address --tags=fairfold-demo `
  --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring `
  --metadata-from-file="startup-script=$env:TEMP\fairfold-startup.sh" `
  --metadata="fairfold-ref=$Ref,fairfold-console-host=$ConsoleHost,fairfold-portal-host=$PortalHost,fairfold-acme-email=$Email"
```

On every boot the start-up script ([startup.sh](../../infra/demo/gcp/startup.sh))
installs Docker, Node.js, Git and certbot if they are missing, clones the
repository at `$Ref` on the first boot, gets the certificate from Let's
Encrypt for both names on the first boot, and runs `pnpm stack` with the two
public hosts. The first boot takes about fifteen minutes, most of it building
the images.

## 8. Watch the first boot

**PowerShell:**

```powershell
gcloud compute ssh fairfold-demo --tunnel-through-iap --command="sudo journalctl --unit=google-startup-scripts.service --follow"
```

The first time, `gcloud` makes an SSH key for you and may ask you to accept
PuTTY's host key: answer yes. The start has finished when the log shows
(output, not a command):

```text
Console: https://console.demo.example.org
Portal:  https://portal.demo.example.org
Mailpit: http://127.0.0.1:8025
```

Press Ctrl+C to stop following the log. Open both addresses in your browser:
each shows its sign-in page, with a valid certificate.

If the log stops at certbot instead, the names do not reach the server yet:
check step 5, then run `sudo fairfold start` as in step 10.

## 9. Fill it with demo data

The stack starts empty. Fill it once, with one scenario:

**PowerShell:**

```powershell
gcloud compute ssh fairfold-demo --tunnel-through-iap --command="sudo fairfold seed configured"
gcloud compute ssh fairfold-demo --tunnel-through-iap --command="sudo fairfold password"
```

The second command prints the password every seeded account shares. The
scenarios are the quickstart's:

| Scenario | What it holds |
| --- | --- |
| `base` | Two funders and their staff, with nothing set up: for the whole [16-step demo](mvp1-demo.md) from step 1 |
| `configured` | `base`, plus Northfield's programme and a round open from ten days before seeding to 21 days after, with its form published: applicants can apply at once |
| `wave1` | `configured`, plus three more funders with CRM, Due Diligence, Forms, Data Protection and Reporting switched on and filled with synthetic rows |

The seed fills only an empty stack. To change scenario, or when the
`configured` round has closed three weeks after seeding, start again from
empty (step 10, `reset`) and seed once more.

[The demo script](mvp1-demo.md) names the accounts and the steps. Where it
says `<console>` and `<portal>`, use the two public addresses.

## 10. Day to day

Every command runs on the server through `gcloud compute ssh`. For example:

**PowerShell:**

```powershell
gcloud compute ssh fairfold-demo --tunnel-through-iap --command="sudo fairfold status"
```

| Command | What it does |
| --- | --- |
| `sudo fairfold status` | The containers and their health |
| `sudo fairfold logs api` | The API's last 200 lines (or `worker`, `proxy`, `console`, `portal`) |
| `sudo fairfold start` | Gets the certificate if it is missing, then builds and starts the stack |
| `sudo fairfold update main` | Moves to another branch, tag or commit and restarts, keeping the data |
| `sudo fairfold reset` | Deletes every row, file and secret, and starts empty. Seed it again after |
| `sudo fairfold password` | The seeded accounts' password |

**Read the emails.** Every email the stack sends lands in Mailpit, which only
the server itself can reach. Open a tunnel to it, leave this window open, and
browse to `http://127.0.0.1:8025`:

**PowerShell:**

```powershell
gcloud compute ssh fairfold-demo --tunnel-through-iap -- -N -L 8025:127.0.0.1:8025
```

Press Ctrl+C to close the tunnel.

**Stop it between demos** to stop paying for the machine. The disk, the data
and the address stay; the stack starts again on its own when the server boots,
in about two minutes:

**PowerShell:**

```powershell
gcloud compute instances stop fairfold-demo
gcloud compute instances start fairfold-demo
```

**The certificate** lasts 90 days. certbot on the server renews it on its
own about a month before it runs out, which stops the proxy for a few
seconds while it does.

## 11. Take it all down

When the demo is over for good, delete the server, its address and its
firewall rules. This deletes the demo data too, which is all synthetic:

**PowerShell:**

```powershell
gcloud compute instances delete fairfold-demo
gcloud compute addresses delete fairfold-demo --region=europe-west2
gcloud compute firewall-rules delete fairfold-demo-web fairfold-demo-ssh
```

Remove the two DNS records at your provider too.

## What is different from `pnpm stack` on a laptop

The server runs `pnpm stack` with `TPS_STACK_CONSOLE_HOST` and
`TPS_STACK_PORTAL_HOST` set, which lays
[compose.public.yaml](../../infra/compose/compose.public.yaml) over the
stack's Compose file:

- The proxy answers for the two public names on ports 80 and 443 of every
  address. Port 80 only redirects to HTTPS.
- The certificate is the Let's Encrypt one, which `fairfold` copies into the
  stack's secrets folder. `pnpm stack` refuses to start without it, and never
  makes its own for a public name.
- The API's and worker's origins are the public addresses, with no port.
- Long-running containers restart if they stop.
- Mailpit stays on `127.0.0.1`, on port 8025.

Everything else is the development stack, with the gaps listed in
[What the first release leaves out](mvp1-known-gaps.md).

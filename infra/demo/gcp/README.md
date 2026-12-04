# The hosted demo on Google Cloud

One Compute Engine machine runs the same containers as `pnpm stack`, on
synthetic data, with Caddy in front for real HTTPS certificates. It is for
showing the product, not for real data: everything in
[the known gaps](../../../docs/demo/mvp1-known-gaps.md) applies, and there are no
backups. The managed service (`infra/terraform/gcp/`) is the route to staging
and production; this is not.

| File                | What it does                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `startup.sh`        | The machine's start-up script: installs Docker and Node.js, starts the stack, seeds it once, starts Caddy |
| `compose.demo.yaml` | Read after `compose.stack.yaml`: the public host names in place of the `.localhost` ones                  |

## The machine

- Debian 12, e2-standard-2 (2 vCPUs, 8 GB: ClamAV alone needs over 1 GB),
  a 30 GB balanced disk, in `europe-west2`.
- A static external address, and a firewall rule that lets in ports 80 and
  443 only to machines tagged `fairfold-demo`.
- The metadata key `startup-script` holds `startup.sh`. `fairfold-ref`
  names the branch to run (default `main`), `fairfold-scenario` the seed
  scenario (default `wave1`), and `fairfold-domain` a domain of your own;
  without one the apps are under `<address>.sslip.io`, which resolves to the
  machine's address with no DNS set-up.

With the gcloud command line (Cloud Shell, bash):

```sh
gcloud compute addresses create fairfold-demo --region=europe-west2
gcloud compute firewall-rules create fairfold-demo-web --network=default \
  --allow=tcp:80,tcp:443 --target-tags=fairfold-demo
gcloud compute instances create fairfold-demo --zone=europe-west2-a \
  --machine-type=e2-standard-2 --image-family=debian-12 --image-project=debian-cloud \
  --boot-disk-size=30GB --boot-disk-type=pd-balanced --tags=fairfold-demo \
  --address=fairfold-demo --metadata=fairfold-ref=main \
  --metadata-from-file=startup-script=infra/demo/gcp/startup.sh
```

The first boot takes 15 to 25 minutes, most of it building the images. Follow
it in the serial port output, or on the machine with
`sudo tail -f /var/log/fairfold-demo.log`. It ends with the two addresses.

## Using it

- The console is `https://console.<domain>/northfield` and the portal
  `https://portal.<domain>/northfield`. The people are those of the
  [demo script](../../../docs/demo/mvp1-demo.md), and their password is in
  `/root/.tps/stack/tps_stack_fairfold/TPS_STACK_SEED_PASSWORD`.
- Mailpit is `https://mail.<domain>`, user `demo`, with the password in
  `/opt/fairfold/mail-password`. No email leaves the machine.
- To pick up new commits on the branch, reset the machine: the script runs
  again on every boot and keeps the data. To start again from an empty
  database, delete `/opt/fairfold/seeded` and run
  `sudo -i bash -c 'cd /opt/fairfold/Fairfold && pnpm stack down --volumes'` first.
- Stop the machine between demos to stop paying for it; the disk and the
  address are all that is charged while it is stopped.

## What it does not do

Every visitor reaches the stack's proxy from Caddy's address, so the request
limits count all of them as one: several people signing in at once can reach
the sign-in limit together. There are no backups, no monitoring and no
updates beyond what a reset pulls in.

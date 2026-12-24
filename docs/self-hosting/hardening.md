# Hardening checklist

Fairfold ships locked down: secrets only as files, every container without
privileges, internal networks for the database, files and scanner, encrypted
connections to the database, HSTS, rate limits at the proxy, and images you can verify. This list is what is
left to whoever runs the server. Work through it before real data goes in,
and again once a year.

Whoever hosts an install holds its security obligations, such as Cyber
Essentials and the data protection impact assessment. The project's own
penetration test and accessibility audit are evidence about the software,
not about your server.

## The server

- [ ] Only ports 22, 80 and 443 are open to the internet. SSH takes keys
      only, no passwords, and no root login.
- [ ] Unattended security updates are on, and someone reboots when the
      kernel asks.
- [ ] Docker's own port is not exposed (no `-H tcp://`), and only the people
      who run Fairfold are in the `docker` group: membership is root.
- [ ] The disk is encrypted at rest, or the provider's volumes are.
- [ ] The server's clock is synchronised (sign-in codes depend on it).
- [ ] Docker's logs are rotated, for example with
      `{"log-driver": "local"}` in `/etc/docker/daemon.json`.

## Secrets

- [ ] `secrets/` is mode 700 and each file 600, owned by the one user who
      runs `./fairfold` (it checks this every time).
- [ ] A copy of `secrets/` sits in escrow away from the server, and the
      backup private keys in two places away from both.
- [ ] Nobody has pasted a secret into a ticket, chat or email. If anyone
      has, rotate it ([secret rotation](../runbooks/secret-rotation.md)).

## Network and domain

- [ ] The certificate is from a public authority and renews from cron
      (`./fairfold certificate renew`).
- [ ] Both host names are on HSTS (the proxy sends it). Once you are sure
      HTTPS works, consider the HSTS preload list for your domain.
- [ ] The sender domain has SPF, DKIM and DMARC, so invitations and
      decisions are not junked or spoofed.
- [ ] If anything sits in front of the proxy (a load balancer or a CDN), it
      passes TLS through: the proxy limits requests by the client's address,
      and must see it. If it cannot, it sends X-Forwarded-For and its
      addresses are in `TPS_TRUSTED_PROXIES`, and nothing else is
      ([install.md](install.md#behind-another-proxy)).
- [ ] If forms are shown on other websites, their host is on a domain that
      serves nothing else of yours, so no cookie of another service reaches it
      ([install.md](install.md#forms-on-other-websites)).
- [ ] You have decided whether Fairfold may call any public host or only the
      ones you list. The outgoing proxy is off by default
      ([install.md](install.md#choose-which-hosts-fairfold-may-call)).
- [ ] The firewall stops containers reaching the cloud provider's metadata
      address (169.254.169.254) and your own network, unless the mail relay
      or backup store is there. Fairfold refuses those addresses itself, and
      this is the second lock.

## Accounts

- [ ] The first administrator signed in and set up an authenticator app,
      and the organisation has at least two administrators.
- [ ] Single sign-on, if the organisation uses it, is set up and tested
      ([single sign-on](../admin/single-sign-on.md)).
- [ ] SAML is off unless an organisation needs it (`TPS_AUTH_SAML`, or
      `api.saml` on Kubernetes): it has had no independent review yet
      ([install.md](install.md#saml-single-sign-on)).
- [ ] You have decided whether organisations may use a stylesheet of their own
      on the portal. It is on by default, and `TPS_PORTAL_CSS=off` stops it
      ([portal-stylesheet.md](portal-stylesheet.md#switch-it-off)).
- [ ] Leavers are removed on their last day
      ([team and roles](../admin/team-and-roles.md)).

## Backups and recovery

- [ ] Off-site backups run nightly and something alerts when one fails.
- [ ] A restore drill has passed, and its time is written down as the
      recovery time you can promise.
- [ ] You know who may get the backup keys out of escrow, and how.

## Updates

- [ ] Someone watches the repository's releases (GitHub's **Watch ›
      Custom › Releases**) and security advisories.
- [ ] Patch releases go on within a week, and security fixes within 48 hours
      ([upgrades](upgrade.md)).
- [ ] Images are always pinned by digest and pulled through
      `./fairfold pull`, which checks their signatures.

## Monitoring

- [ ] Something checks `https://<console host>/` from outside every few
      minutes and alerts when it fails.
- [ ] The server's disk, memory and the Docker volumes' size are watched:
      PostgreSQL stops writing when the disk is full.
- [ ] `./fairfold compose logs` is kept for 30 days somewhere off the server
      if your policies ask for it. The logs hold no request bodies, query
      strings or client addresses at the proxy.

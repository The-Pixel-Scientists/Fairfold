# Self-hosting Fairfold

Fairfold is open source (AGPL-3.0-or-later). Anyone may take a release and
run it themselves, on their own domain, with no licence fee and nothing
calling home. Each release's images are public, signed by the release
workflow, and carry their software bills of materials, so you can check
what you run came from that release
([ADR 0060](../adr/0060-self-hosting-kit.md)).

## Choose a route

| Route                                | Good for                                                     | Guide                           |
| ------------------------------------ | ------------------------------------------------------------ | ------------------------------- |
| One Linux server with Docker Compose | Most funders: one server, everything included, about an hour | [Install](install.md)           |
| Kubernetes with Helm                 | Teams that already run Kubernetes and managed PostgreSQL     | [Kubernetes](kubernetes.md)     |
| Google Cloud with OpenTofu           | Cloud Run and Cloud SQL in your own Google Cloud project     | [Google Cloud](google-cloud.md) |
| On your own computer, with demo data | Trying Fairfold out, or developing it. Not an install        | [Quickstart](quickstart.md)     |

## Running it

- [Upgrades](upgrade.md): what a release promises, and how to move to it.
- [Backups and restores](backup-and-restore.md): off-site backups and the
  timed restore drill, for each route.
- [Hardening checklist](hardening.md): what is left to whoever runs the
  server.
- [Clean-install rehearsal](rehearsal.md): the check before each release
  candidate.
- [Administrator guide](../admin/README.md): everything an organisation's
  administrator does in the console, once it is running.
- [Funder stylesheets](funder-stylesheet.md),
  [a portal's own stylesheet](portal-stylesheet.md),
  [warehouse snapshots](warehouse-snapshot.md),
  [logging emails against records](logged-email.md) and
  [open grants data for the Funding Map](open-grants.md).

## Help with hosting

You can run Fairfold entirely yourself, or have a supplier you choose run it
for you. The Pixel Scientists can also do it, in one of three ways:

- **Set it up on your own server.** £1,500 once. Support after that is optional,
  at £1,200 a year.
- **Shared hosting on our server.** £600 a year if you give out up to £100,000,
  or £1,200 if you give out up to £500,000. You share the server with other
  funders, and the database keeps each funder's records apart.
- **Your own hosted server.** From £3,000 a year, plus £750 once to get you
  started. Nobody else is on it.

The software is the same in all of them.
[What it costs](https://fairfold.org.uk/#cost) has the detail, or email
[info@thepixelscientists.com](mailto:info@thepixelscientists.com).

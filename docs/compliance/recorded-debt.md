# Recorded debt

The project's definition of done lists conditions every piece of work should
meet. Fairfold has not yet met two of them. They are logged as debt, and this
page says where each stands. It also lists the gaps the first release
recorded in October 2026, with their state in the code at v1.0.

The software runs on synthetic data until you have completed your own
assessment and the project's own Gate 1 work is complete. Gate 1 covers the
penetration test, Cyber Essentials Plus, the data protection impact
assessment, data processing agreements and the audits.

## Definition-of-done items not met

| Item                                           | State at v1.0                                                                                                                                                               | When it closes                                                                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Acceptance criteria pass in staging            | Partly. Each release's signed images deploy unchanged to the demo site, and the end-to-end journeys run against those images in CI. No separate staging site takes traffic. | When a staging site runs the release and the demonstration round's end-to-end test passes there.                                              |
| Another engineer reviews and approves the work | Open. One maintainer reviews the work today.                                                                                                                                | When independent reviewers have checked sign-in and row-level security, and a second reviewer covers module server code. No date is promised. |

## Gaps the first release recorded

[What v1.0 leaves out](../demo/mvp1-known-gaps.md) lists every gap that is
still open, in plain words. This table follows the first release's groups.
"Closed" means the feature exists and has tests. It does not mean the
feature has had an external review.

| Group                                                                      | State          | Notes                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign-in with passkeys, single sign-on and backup codes                     | Closed in code | Passkeys, OpenID Connect single sign-on, backup codes and email change are in `apps/api/src/auth/`. SAML is not built. Not externally reviewed.                                                                                      |
| Rate limits and the outbound request guard                                 | Closed in code | `apps/api/src/limits/`, `apps/api/src/outbound/`.                                                                                                                                                                                    |
| Retention, subject access and erasure across modules                       | Closed in code | `apps/api/src/platform/retention/`, `apps/api/src/platform/subject-access/`, `apps/api/src/platform/erasure/`. Payments' own records are not yet in subject access or erasure.                                                       |
| Reverse proxy and file sweeping and rescanning                             | Closed in code | `infra/proxy/`, `apps/api/src/platform/files/`.                                                                                                                                                                                      |
| Runbooks for incidents, lockout, deactivation, restore and secret rotation | Closed         | See [runbooks](../runbooks/README.md).                                                                                                                                                                                               |
| Backups with an off-site copy                                              | Closed in code | The self-hosting kit backs up to an object-lock store ([backup and restore](../self-hosting/backup-and-restore.md)). One install and restore rehearsal is recorded, on 19 December 2026 ([rehearsal](../self-hosting/rehearsal.md)). |
| Dashboards and alerts                                                      | Closed in code | `infra/observability/`. You deploy and watch them.                                                                                                                                                                                   |
| Hardening guide                                                            | Closed         | [Hardening checklist](../self-hosting/hardening.md).                                                                                                                                                                                 |
| Encryption in transit between the migration job and the database           | Open           | They connect without TLS, on the install's own internal network. Do not point them at a database anywhere else.                                                                                                                      |
| Egress filtering of containers                                             | Partly closed  | The Helm chart ships network policies. Compose cannot filter what leaves a container: use a host firewall rule or an egress proxy.                                                                                                   |
| Helm chart                                                                 | Closed in code | `infra/helm/`, installed on a fresh cluster in CI ([Kubernetes](../self-hosting/kubernetes.md)).                                                                                                                                     |
| Penetration test and Cyber Essentials Plus                                 | Open           | Not yet done. These belong to the compliance track.                                                                                                                                                                                  |
| External accessibility audit                                               | Open           | Not yet done. See [accessibility results](accessibility-results.md).                                                                                                                                                                 |
| Screen-reader checks                                                       | Open           | The [script](../accessibility/screen-reader-script.md) is written; no run is recorded yet.                                                                                                                                           |
| Wave 1 and wave 2 tools                                                    | Closed in code | Every tool has its screens and tests. Each module's readme lists what it leaves out.                                                                                                                                                 |

## What you must do

- Treat every "open" row as a risk in your own risk register.
- Re-check this page against the release you deploy. The second edition of
  this pack will restate it.

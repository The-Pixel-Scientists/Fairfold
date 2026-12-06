# Fairfold Communications

**Planned for launch in 2027.** A first version is being built on synthetic
data.

Mailings and stories, sent and published only with consent. A mailing is
whatever you call it: a newsletter, an announcement or an invitation. It goes
to the people in an audience who have agreed to hear about its purpose, and
the check runs again for each person at the moment of sending
([ADR 0033](../../docs/adr/0033-consent-and-communications.md)).

Like every Fairfold tool, Fairfold Communications works on its own or
alongside the others. It runs on the shared platform: accounts and
permissions, an audit log, the shared record of organisations and people, and
the data warehouse. See the [project README](../../README.md) for the whole
suite and what is built today.

Code name: `engage`.

## Switching it on

No tenant has the tool unless a tenant admin switches it on
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## What belongs to this module

| What                             | Where                                               |
| -------------------------------- | --------------------------------------------------- |
| Database schema                  | `engage`                                            |
| Migrations                       | `packages/db/migrations/NNNN_engage_<description>/` |
| Field classification             | `packages/db/classification/engage.ts`              |
| Generated database types         | `packages/db/src/generated/engage.ts`               |
| Published contracts              | `modules/engage/src/contracts/`                     |
| Routes and services              | `modules/engage/src/server/`                        |
| Staff screens                    | `modules/engage/src/console/`                       |
| Applicant and respondent screens | `modules/engage/src/portal/`                        |
| Guides                           | `modules/engage/docs/`                              |

Its entry points, `@pixel-scientists/engage/contracts`, `/server`, `/console`
and `/portal`, follow the same import rules as every module's (see the
[party module](../party/README.md#entry-points)), and `pnpm check` enforces
them.

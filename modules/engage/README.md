# Fairfold Communications

**Part of v1.0, planned for 8 January 2027.** A first version is on the
demo, on synthetic data.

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

## What is built

- **Mailings.** Staff write a draft, choose who it goes to and what those
  people agreed to hear about, and see who it would reach before sending.
  The audience is everyone who agreed, a CRM list or a CRM segment; an
  organisation there gives its current contacts.
- **Sending with the consent check.** Sending adds one delivery for each
  person in the audience. The worker takes them a few at a time and asks the
  shared record about each person at that moment, so someone who withdraws
  after the mailing was queued is not written to. A mailing can be stopped
  while it waits.
- **A way out in every message.** Each mailing ends with a visible link to
  the portal's unsubscribe page for the funder, and carries the one-click
  unsubscribe headers mail programs show as a button. Either one withdraws
  the person's agreement for that purpose, so the next mailing leaves them
  out with the reason.
- **What happened.** Each delivery keeps how it ended: sent, left out with
  the reason, or failed. The mailing's page counts them by reason and names
  no one. Deliveries hold a person's id and never an address.
- **Data protection.** A person's deliveries are in their subject access
  export, and move with them when two records are merged.

A server sends mailings only when the unsubscribe and suppression secrets are
set (`TPS_UNSUBSCRIBE_SECRET` and `TPS_SUPPRESSION_SECRET`). Without them the
screens work and the send button says why it cannot send.

## Not built yet

- Purposes a funder defines for itself. Today a mailing uses the shared
  record's own list of purposes.
- A second try for an email that failed.
- The names of the people behind each delivery on the mailing's page.
- Stories, and the public page of what a funder funds.

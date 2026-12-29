# Communications

**Part of v1.0**, and on the demo.

Mailings and stories, sent and published only with consent. A mailing is
whatever you call it: a newsletter, an announcement or an invitation. It goes
to the people in an audience who have agreed to hear about its purpose, and
the check runs again for each person at the moment of sending
([ADR 0033](../../docs/adr/0033-consent-and-communications.md)).

Like every Fairfold tool, Communications works on its own or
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

## What reaches the warehouse

Each tool's data contract sets what it sends to the shared warehouse. This
module sends its mailings with what became of each email, its stories and its
events as codes, counts and dates, and never who was written to or came.
[Data contracts](../insight/docs/data-contracts.md#contracts-in-this-release)
lists every contract in this release.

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
- **What happened, and to whom.** Each delivery keeps how it ended: sent,
  left out with the reason, or failed. The mailing's page counts them by
  reason, and lists who it went to by name from the shared record, filtered
  by what happened, for anyone who may read mailings. Deliveries hold a
  person's id and never an address.
- **The funder's own purposes.** A mailing is about one of the purposes the
  funder lists under **Settings**, **Contact purposes**, such as future
  funding or events, and goes only to people who agreed to that one. An
  archived purpose is no longer offered for a new mailing.
- **A second try.** When the mail server could not be reached, was slow or
  turned an email away for the moment, a member who may send can try the
  failed emails again, up to three times and for 7 days after the mailing
  finished, while the news is still fresh. A refused address is never tried
  again. Each person is checked again as it sends, so someone who withdrew
  since is left out with the reason.
- **A link to the funder's mailing service.** Lists and segments go to the
  funder's own Mailchimp account as tags, for the people who agreed to one
  purpose. An unsubscribe on either side counts on both, and an erasure here
  deletes the person there
  ([ADR 0131](../../docs/adr/0131-the-link-to-a-mailing-service.md),
  [guide](../../docs/admin/mailing-service.md)). It has been tested against a
  stand-in, not yet against Mailchimp itself.
- **Stories with consent.** Staff write a story about work the funder
  supports and record, for each person in it, the day they agreed and how.
  A story is published only while everyone recorded against it has consent
  that holds and is still on the shared record. Withdrawing someone's
  consent takes a published story down at once, and the story keeps why.
  Published words never change, and a story taken down stays down.
- **Pictures in stories.** Each one says in words what it shows, why the
  funder may use it and who can be recognised in it. Agreeing to a picture is
  asked for apart from agreeing to the words, and a story with a picture of
  somebody who has not agreed cannot be published. Hidden details, such as
  where a photograph was taken, are removed as it is uploaded.
- **A public page of what the funder funds.** On the portal, for anyone, with
  no account: released awards, with search, filters and totals, and published
  stories. Staff choose what it shows, publish it, and can keep an award off
  it with a reason. A person given an award is never named
  ([ADR 0071](../../docs/adr/0071-a-public-page-of-what-a-funder-funds.md),
  [guide](../../docs/admin/public-page.md)).
- **What needs doing.** The first page says which mailings, stories and events
  are waiting on somebody, and how many emails went out each month. Every
  mailing, story, event and the public page has its history.
- **Published stories outside the product.** The stories published now are
  a read an agent tool (`engage_list_published_stories`) can make, so a
  funder's own website or assistant can show them. A story whose person has
  since been erased drops out of that list straight away.
- **Data protection.** A person's deliveries, story consents and the pictures
  they are in are in their subject access export, and move with them when two
  records are merged. Erasing a person takes down the stories they are in,
  clears the words and deletes the pictures of them.

A server sends mailings only when the unsubscribe and suppression secrets are
set (`TPS_UNSUBSCRIBE_SECRET` and `TPS_SUPPRESSION_SECRET`). Without them the
screens work and the send button says why it cannot send.

## Not built yet

- Video and sound in stories.
- A choice of layouts for the public page.
- Agreement given by a parent or guardian, recorded as theirs.

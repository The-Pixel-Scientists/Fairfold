# Membership

**First version, new in v1.0.** It has been tested on synthetic data only.

Members, subscriptions, events and professional development, for membership
bodies and any organisation with members.

Like every Fairfold tool, Membership works on its own or alongside the others.
It runs on the shared platform: accounts and permissions, an audit log, the
shared record of organisations and people, and the data warehouse. See the
[project README](../../README.md) for the whole suite and what is built today.

Code name: `membership`. The
[administrator guide](../../docs/admin/membership.md) says how to set it up
and use it, and [ADR 0078](../../docs/adr/0078-membership.md) says why it is
built as it is.

## What is built

- **An overview.** What is waiting: applications to answer, who is due or late
  to renew, amounts paid late and development records to check.
- **People and organisations as members**, in grades the organisation names
  and prices, for a set number of months or for life.
- **Applying on the portal**, with a form the organisation builds in Forms or a
  short message, and a second person to approve if the organisation wants one.
- **Renewing.** The next term is asked for before the last one ends, with
  reminders on days the organisation chooses. Nobody lapses until a member of
  staff says so.
- **Subscriptions as amounts due and paid.** Part payments, refunds,
  corrections and write-offs are recorded one by one, or many at once from a
  bank statement. Fairfold does not take the money.
- **Events for members**, with places, a price for each grade and who came.
  The event itself is the one in Communications.
- **Professional development.** Members plan their year, set goals, log what
  they did and add evidence. Staff pick a sample to look at, and a person
  decides each one.
- **A directory** that members choose to be in, for other members or for
  anyone.
- **The members' own pages.** Their membership, what they owe and how to pay,
  events, development and what the directory says about them. Someone who looks
  after an organisation's membership has that there too.
- **A certificate** of membership as a PDF, for a member to download while
  their membership is running, if the organisation gives one.
- **Members from a file.** Bringing in the members there are already, each with
  the term they are in, after a check of who each one is on the shared record.
- **A bank statement matched.** Payments in a bank's CSV file, each matched to
  what a member owes by their number or name, and recorded once somebody has
  looked.
- **Figures over time.** Members each month, who joined and went, how many
  renewed and what was paid, for one grade or all of them.
- **On the shared record.** A person's or an organisation's membership shows
  on its CRM page to staff who may see members.
- **Reporting.** Members, terms, amounts, payments, places and activities reach
  the data warehouse without anything anyone wrote
  ([data contracts](../insight/docs/data-contracts.md#membership-version-1)).

## What is not built yet

- Taking money by card or Direct Debit. Payments are recorded by hand.
- Reading a bank account by itself. Payments come from a file somebody chooses.
- VAT. A price is what a member pays, with no tax worked out or shown.
- Cards. A certificate is one page to print, with no code to check it by.
- Certificates for names in scripts the document typeface does not cover, such
  as Greek, Cyrillic or Vietnamese.
- Branches or regions, each with members of its own.

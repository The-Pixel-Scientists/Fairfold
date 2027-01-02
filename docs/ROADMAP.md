# Roadmap

Where Fairfold is today and where it is going next. The detail lives in
GitHub: every planned piece of work is an
[issue](https://github.com/The-Pixel-Scientists/Fairfold/issues), grouped
into a [milestone](https://github.com/The-Pixel-Scientists/Fairfold/milestones)
for each release. This page is the summary. These are plans, and dates can
move. When one does, the milestone changes first and this page follows.

Last updated 30 December 2026.

## In one minute

- **Done:** the demo of a whole funding round, from application to outcome
  ([v0.1.0](https://github.com/The-Pixel-Scientists/Fairfold/tree/v0.1.0),
  October 2026). The shared platform, first versions of the five wave 1 tools
  (CRM, Due Diligence, Forms, Data Protection and Reporting) and the five wave 2
  tools (Payments, Impact, Governance, Communications and Integrations) are in
  the repository, and the latest releases are on the
  [releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).
- **Now:**
  [v1.2.4](https://github.com/The-Pixel-Scientists/Fairfold/releases/tag/v1.2.4)
  is twenty-two tools in a signed release that an organisation can install on
  its own server and domain, with what [v1.2](#new-in-v12),
  [v1.2.1](#new-in-v121) and [v1.2.2](#new-in-v122) add to v1.1, and the
  fixes in [v1.2.3](#new-in-v123) and [v1.2.4](#new-in-v124). The
  eleven above have each had a depth pass:
  dashboards, history over time, lists that scale, fields and forms each funder
  defines, and payments in more than one currency, in the UK and abroad. The
  other eleven are first versions: Fund Accounting, Volunteers, Recruitment,
  Case Management, Field App, Organisation Profile, Funding Map, Bid Manager,
  Activities, Fundraising and Membership.
- **Next:** what the first organisations to use it ask for, and fixes as we find
  them. Fixes come out as v1.2.5 and so on.

You can try it without installing anything at
[demo.fairfold.org.uk](https://demo.fairfold.org.uk/): a live demo at an
invented funder, where you sign in with one click as one of twelve people.
Everything in it is made up, and it is wiped every night.

## Releases to v1.0

Each release is one batch of work, merged when its tests pass, tagged, signed,
deployed to the demo and checked as every persona on the same day.

| Release                                                                  | Target               | What it brings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [v0.4.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/1)   | Released 12 December | Wave 1 depth: single sign-on, roles each organisation defines, scheduled reminders, written review answers, countries of work and benefit, a real sanctions list, forms answers in the warehouse, undoing any merge. Releases deploy to the demo by themselves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [v0.5.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/2)   | Released 13 December | Money after the award: agreements and conditions the grantee accepts in the portal, variations, closeout, spend against each budget line, payments in the warehouse. Grantees report impact figures with evidence. Prizes and staged challenges, judged by outside panels. Released as v0.5.1                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [v0.6.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/3)   | Released 14 December | The rest of wave 2 and the start of the depth pass: a staff home page, a menu each funder arranges, a grants register and a page for each grant, a grantee's own grant page, board packs as accessible PDFs, conflicts checked on votes, unsubscribe links, stories with consent, and agents that draft but never decide                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [v0.7.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/6)   | Released 18 December | Dashboards for every programme and round, a grant's status and people over time, the history of each record, commitments month by month, a payments ledger and remittance advice, organisations and people seen whole in CRM, and fields of each funder's own                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [v0.8.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/7)   | Released 18 December | What larger funders need: risks, partners, events, programme business cases, invited and individual applicants, a question bank, document links and history imports, grants in more than one currency, a warehouse feed to BigQuery or PostgreSQL, and email logged against records                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [v0.9.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/4)   | Released 18 December | Release candidate work: a second security pass, every journey in Firefox and Safari's engine, a screen reader script, a copy pass, guides, report dashboards and scheduled report emails, fields of every type, forms built from them, and a flow designer for each round's stages. Released with fixes as v0.10.0                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [v0.12.3](https://github.com/The-Pixel-Scientists/Fairfold/tree/v0.12.3) | Released 23 December | From v0.12.0 on: a home page for each role, sortable lists and an overview page for every tool, delegated authority that decides who may approve what, colleagues sharing an application, award changes asked for in the portal, addresses in any country, payments the bank returns, and payments in subject access and erasure. v0.12.2 and v0.12.3 add fixes                                                                                                                                                                                                                                                                                                                                                                                           |
| [v1.0.0](https://github.com/The-Pixel-Scientists/Fairfold/milestone/5)   | Released 24 December | The candidate and its fixes: payments to accounts outside the UK, a history panel on every record (payees, payment runs, forms and frameworks too), CRM segments by the funder's own fields, every type of the funder's own field in the warehouse (with typed words cleaned as they are saved), the signed-in person's name in the header, reports over time with money paid to grantees by quarter, consent counted for each of the funder's own purposes, each organisation's due diligence (risk, checks, visits, registers) on one page, a clean install by someone following only the guides, and whatever the install rehearsal turns up. With it come the first versions of eleven more tools, and the rest of what is [new in v1.0](#new-in-v10) |

v1.1.1, released on 29 December 2026, is the first full release after it. It takes
the place of v1.0.1 and v1.0.2, which were never published, and holds their fixes.
v1.1.0 came out earlier the same day, but its release run stopped at the licence
review. v1.1.2 followed that evening with fixes.

v1.2.0, released on 30 December 2026, adds what is [new in v1.2](#new-in-v12)
and about 85 fixes to exports and imports. v1.2.1 adds what is
[new in v1.2.1](#new-in-v121) and more fixes, v1.2.2 what is
[new in v1.2.2](#new-in-v122). v1.2.3 and v1.2.4 are
[fixes](#new-in-v123) [alone](#new-in-v124), so use v1.2.4.

## Self-hosting, alongside every release

v1.0 means an organisation can take a signed release, host it on its own
domain, and it works. That work runs beside the feature releases and is
tracked under the
[self-hosting label](https://github.com/The-Pixel-Scientists/Fairfold/labels/area%3A%20self-hosting):

- installs from signed release images, with signatures checked, so nobody
  builds from source;
- three ways to install: Compose on one server, Helm for Kubernetes, and
  OpenTofu for Google Cloud, each taking the host's own domain and mail relay;
- one command on first run that creates the first funder and administrator,
  and another that invites that administrator again if the first email is
  lost;
- safe upgrades from one release to the next, with notes for hosts;
- backups on every target, one command that restores one on the Compose kit,
  tested on every change, and a timed restore rehearsal;
- install, upgrade, hardening and admin guides, tested by a clean install on
  a fresh account before v1.0.

## Finding your way around the issues

Every roadmap issue carries labels that say what it touches and what kind of
work it is:

- `module: …` for the tool it belongs to, `module: platform` for shared parts,
  and `area: …` for self-hosting, the demo, releases and docs;
- `track: feature`, `track: infra` or `track: QA`;
- `needs-Aaron` where the work waits on the maintainer, and `parked` for what
  comes after v1.0.

## New in v1.0

What v1.0 adds to v0.12.3, beside the fixes:

- **Fellowships** as a kind of programme: the host, dates, supervisors and
  mentors, reviews, extensions and pauses, the stipend, and each year's cohort
  ([guide](admin/fellowships.md)).
- **Community votes** on a round: who may vote, one secret ballot each, four
  ways of voting, the count and its checks, and results published once every
  applicant has heard ([guide](admin/community-votes.md)).
- **A public page of what a funder funds**, made from released awards and
  published stories, and pictures in stories with the consent of whoever is in
  them ([guide](admin/public-page.md)).
- **Number and date formats**: each funder chooses the country whose formats it
  uses, and each person can choose their own
  ([guide](admin/settings-and-theme.md)).
- **Larger uploads**: a question can take files of up to 100 MB, sent in parts
  that carry on after a lost connection
  ([guide](admin/first-round.md)).
- **Forms on a funder's own website**: a form can be shown inside a page of
  the funder's site, on the websites the funder lists
  ([guide](../modules/forms/docs/embedding.md)).
- **Changes through the API**: another system can create and change the records
  an administrator allows, and each change is in the audit log
  ([guide](../modules/connect/docs/changing-records.md)).
- **An SDK for developers**: a typed TypeScript client for the API, and a check
  that a webhook came from your install
  ([guide](../packages/sdk/README.md)).
- **Bringing data in**: organisations, people, applications and payments from
  any system's files, matched to Fairfold's fields, checked before loading, and
  run again when the files change ([guide](admin/bringing-data-in.md)).
- **SAML sign-in** for members, beside OpenID Connect, off until whoever runs
  the install turns it on ([guide](admin/single-sign-on.md)).
- **Portal stylesheets**: a funder's designer can style the portal with CSS of
  their own, checked line by line and tried in a preview before it goes live
  ([guide](admin/settings-and-theme.md)).
- **Encrypted database connections and an outgoing proxy** in the install kit:
  the first is always on, and the second sends every outgoing request through
  one place ([guide](self-hosting/install.md)).
- **Forms that do more**: a limit on places and one response each, closing
  and archiving, follow-up with notes, emails when responses arrive, and results
  that compare groups ([guide](../modules/forms/docs/index.md)).
- **Organisation Profile** has its first version: an organisation gives its
  details, people, policies and bank evidence once, and chooses what each
  funder sees ([guide](admin/organisation-profile.md)).
- **Bid Manager** has its first version, for charities that apply: funders to
  ask, bids and their deadlines, answers to use again, sign-off, and win rate
  over time ([guide](admin/bid-manager.md)).
- **Funding Map** has its first version: who funds what, and where, from the
  grants funders publish, with your own beside them
  ([guide](admin/funding-map.md)).
- **Volunteers** has its first version: roles, applications, checks, shifts,
  hours, expenses and thanks ([guide](admin/volunteers.md)).
- **Recruitment** has its first version: from the decision to recruit, through
  shortlisting with names hidden, to an accepted offer
  ([guide](admin/recruitment.md)).
- **Membership** has its first version: members, subscriptions, events and
  professional development ([guide](admin/membership.md)).
- **Case Management** has its first version, for organisations that support
  people directly: a case from referral to close, which only the people on it
  can open ([guide](admin/case-management.md)).
- **Field App** has its first version: monitoring visits taken out on a phone,
  with or without a signal ([guide](admin/field-app.md)).
- **AI agents can propose a change** to a record, for a person to decide on
  ([guide](admin/ai-agents.md)).
- **Governance** keeps registers of risks, policies and incidents, and trustees
  read their papers on pages of their own ([guide](admin/governance-registers.md)).
- **Fund Accounting** has its first version: restricted and unrestricted
  funds, budgets, which funds each award draws on, and moves between budgets
  with approval.
- **Payments** keeps money owed back, such as unspent grants and recoverable
  grants, and links to the organisation's accounts package, starting with
  Xero, or by a file any package can import.
- **Activities** has its first version: a charity's own projects with their
  budgets, partners and milestones, buying with quotes and approval,
  contracts, help given to grantees, outcomes in Impact, and a report that
  puts that work beside the grants.
- **Fundraising** has its first version: supporters on the shared record, gifts
  recorded or imported, regular gifts, pledges and legacies, campaigns, a
  pipeline of funders and major donors, thank-you letters, and Gift Aid claims
  that a person sends to HMRC.

## New in v1.2.4

Fixes, and nothing new to learn. They come from trying v1.2.3 on the demo, and
from the tools the last round of testing had not reached: Bid Manager, the field
app, agents and invitations. Each tool's changelog lists its own.

- **Withdrawn offers** no longer count as awards on dashboards, in board packs or
  in reports. What was paid on one still shows, and can still be audited.
- **Repayments** pay off what Payments has as owed on the grant, the oldest first.
- **Applying.** Taking back a request for changes puts back the answers and files
  last sent, and keeps what had not been sent beside them. An applicant whose
  connection dropped while saving can carry on.
- **Merged records.** Somebody merged into another record gets no mailings of
  their own, and undoing the merge keeps any request to stop.
- **Bids.** A fund's closing day and limit are checked, and moving a bid from an
  older copy no longer clears how it ended.
- **Leaving the team** no longer shuts somebody out of the portal where they also
  apply or sit on a board.

"Started" in the case figures now counts a case once, however often it is
reopened, so past months can be lower than before.

## New in v1.2.3

Fixes, and nothing new to learn. About 125 faults were found by working through
the demo as applicants, grantees, staff and trustees, and most are put right in
full. Each tool's changelog lists its own.

- **What was there before.** Where a record is changed, its history now keeps what
  it said as well as that it changed: an application sent back, a budget line, a
  case concern, a bid's answers, a mailing.
- **Money.** Totals count an award as it stands after it is varied, withdrawn or
  paid back, and nothing is sent to be paid beyond the award.
- **Two people at once.** A page saved from an older copy no longer undoes what a
  colleague, or your other device, saved since.
- **Applying.** A round's rules are checked again when an application is submitted,
  and staff are told when answers change after a review.
- **Asking you to stop.** Staff can record that somebody does not want to be
  contacted, and mailings leave them out.
- **Roles.** The permissions of a role are grouped by tool and say what else they
  need. A role you made can hold delegated authority. Two roles can't have names
  that look the same, and changing somebody's roles says first that it signs them
  out.
- **Menus and links.** The menu shows a tool only to somebody who can open a page
  in it, and a link shows only where it leads somewhere they can go.
- **Phones.** Fields and buttons are bigger on a touch screen.

Impact's progress against a target now counts only the results in the target's own
dates and programme, so some percentages will be lower than before.

## New in v1.2.2

- **Look up charities and companies from your own server.** An organisation
  hosting Fairfold itself can turn on the UK Sanctions List, the three charity
  registers and Companies House, each on its own
  ([guide](self-hosting/install.md)).
- **Standard agreement terms.** Write a programme's terms once, and each new
  agreement starts from them.
- **Tables that add up.** A form can hold a table's total to another answer, such
  as a budget to the amount asked for.
- **Gifts given back** have a table of their own in Reporting.

## New in v1.2.1

- **A dashboard for every tool.** Reporting has one ready made for each tool, with
  nothing to set up. Copy one to make it yours. Your own can show headline
  figures with targets, and heat maps ([guide](admin/reporting.md)).
- **Figures from your own warehouse.** What a funder's analysts work out in
  BigQuery or PostgreSQL, such as a risk score or a deprivation decile, comes back
  onto the organisation or grant it is about, with where it came from and the day
  it is for. It never changes a record, a decision or a payment
  ([guide](admin/figures-from-your-warehouse.md)).
- **Deciding.** What each reviewer wrote and what the budget comes to are there
  while you record a decision. Feedback can be corrected after it is out, and what
  it said before is kept ([guide](admin/releasing-decisions.md)).
- **References.** Ask everyone an applicant named in one go. A referee who has not
  answered is reminded once
  ([guide](admin/first-round.md#7-ask-for-references)).
- **Analysts** can open How grants are doing and the Scorecard without being able
  to read an application.
- **Easier to use.** About 140 fixes to how pages look and read, and to using them
  from the keyboard, with a screen reader, on a phone or in high contrast.

## New in v1.2

What v1.2 adds to v1.1, beside the fixes:

- **Reasons and feedback.** A decision can say why there was no award, from the
  funder's own list, with a count of each. The applicant reads the feedback
  written for them once the decision is released
  ([guide](admin/releasing-decisions.md)).
- **Fairer scoring.** A rubric can say what each score means, shown to reviewers
  as they choose, and start from one used before. Heat maps show where reviewers
  disagree. Scores can allow for reviewers who mark high or low, with the
  originals always beside them ([guide](admin/scoring.md)).
- **Which grant fits.** Anyone can check the open grants against who they are,
  where they work and how much they need, before they sign up. Nothing they
  type leaves their browser
  ([guide](admin/first-round.md#6-help-people-find-the-right-grant)).
- **What is left in each fund.** Fund Accounting starts from a balance copied
  from the accounts, adds what came in, and takes off what was paid and
  promised ([guide](admin/funds.md#what-is-left-in-a-fund)).
- **Funds held for donors.** A foundation that keeps money for a donor can work
  out its charges, keep capital apart from what may be spent, record what the
  donor said about an award, and print a statement that adds up
  ([guide](admin/donor-funds.md)).
- **Donations and Gift Aid in the accounts.** The link to the accounts package
  sends them, coded to their funds, without naming a donor
  ([guide](admin/accounts-package.md#send-donations-and-gift-aid)).
- **Payments coming in.** Fundraising reads a charity's own Stripe, PayPal or
  GoCardless account and never takes a payment, and it takes in files from
  JustGiving and Enthuse. Each payout is matched to the gifts, fees and refunds in
  it, and cash and cheques are paid in together. Refunds, disputed cards and
  failed payments put the gift and its Gift Aid right
  ([guide](admin/fundraising.md#connect-stripe-paypal-or-gocardless)).
- **Receipts and small donations.** Donors can be emailed a receipt when their
  payment is recorded, and a Gift Aid claim can take in small cash and
  contactless donations that have no declaration
  ([guide](admin/fundraising.md#claim-on-small-cash-donations)).
- **QuickBooks Online and Sage Intacct,** linked beside Xero. Start with a
  test company, then move to your own
  ([guide](admin/accounts-package.md)).
- **Payments matched to the bank.** A CSV file from online banking shows which
  payments left the account, which did not and which may have left twice. The
  browser reads it and never sends it to Fairfold
  ([guide](admin/bank-matching.md)).
- **References for applicants.** A round can ask applicants to name people who
  can speak for them. Staff email one a link when they want a reference, and
  the referee answers the funder's own questions without an account
  ([guide](admin/first-round.md#7-ask-for-references)).
- **Ratings and a scorecard.** Every live grant is red, amber or green from its
  own records, by thresholds the funder sets, and says why. Each programme has a
  scorecard, and every figure opens the grants behind it
  ([guide](admin/ratings-and-scorecards.md)).
- **More to ask on a form.** Questions that run from agree to disagree, in your
  own words, and an earliest and a latest date on a date question, in every form
  ([guide](admin/first-round.md)).
- **Agreements signed by more than one person.** A funder says how many people
  at the grantee must sign. Each signs in as themselves, and signs again if the
  terms change before everybody has ([guide](admin/signing-agreements.md)).
- **Emails, dropped in.** Drag an email from a mail program onto a person, an
  organisation, a grant or an application and it is kept there with its
  attachments. Dropped on a conversation, it becomes a message in it
  ([guide](admin/keep-an-email.md)).
- **Who else funds an organisation.** The grants other funders have published for
  it, in CRM and beside its application. They are matched on charity and company
  number, and a name alone counts for nothing until somebody confirms it
  ([guide](admin/funding-map.md#see-who-else-funds-an-organisation)).
- **Who you speak to.** A page in CRM shows when somebody last spoke to each group
  of organisations, how they are linked, and who you know but have never funded
  ([guide](admin/relationships.md)).
- **How every grant is doing.** Each live grant on one page: what is late, what
  is waiting for you, and what the grantee answered in their latest report
  ([guide](admin/keeping-track.md)).
- **Applications under way.** How many are being written in each open round, and
  how many changed this week. Counts only: never what is in one, or who is
  writing it ([guide](admin/keeping-track.md#applications-under-way)).
- **How long decisions take.** From sent to decided and told, for each round and
  programme, with how many still wait and for how long
  ([guide](admin/keeping-track.md#how-long-decisions-take)).
- **Your mailing service.** Link your own Mailchimp account. Lists and segments
  go there as tags, for the people who agreed, and unsubscribes and erasures
  cross both ways ([guide](admin/mailing-service.md)).

## New in v1.1

What v1.1 adds to v1.0, beside the fixes:

- **Two people at once.** The second person to save a record is told that it has
  changed. A tool's settings keep both people's changes.
- **Conversations.** A grant holds any number, each with everyone at the
  recipient or with one person. They go out as email, replies come back into
  them, and reminders and decisions are recorded there too
  ([guide](admin/conversations.md)).
- **Messages waiting.** One list, across every application and grant, of the
  conversations with new messages or an email to check.
- **Changes from a message.** Everything one email asks for is written down in
  one go, decided one by one, and linked both ways to the change it led to.
- **Original, agreed and actual.** Each grant shows its dates, award, payments,
  reports and budget as first agreed, as agreed now and as they happened
  ([guide](admin/grant-dates.md)).
- **Applicants** can copy their answers from an earlier application, and read
  every question before they start.
- **Trustees** can decide something between meetings and ask about a meeting's
  papers, in the portal.
- **Calendars.** Shifts, interviews and appointments go into anyone's own
  calendar, by a file or a private link.
- **Bringing people in.** Members and volunteers come in from a spreadsheet, and
  a person can be kept with no email address.
- **Appointment reminders** in Case Management, by email, only where the service
  and the person have both said yes
  ([guide](admin/case-management.md#remind-people-of-appointments)).
- **Recruitment** collects references by email, and **Forms** keeps a waiting
  list.
- **Money** follows the organisation's own currency in Grants, Payments, Impact
  and Forms. Gift Aid stays in pounds.
- **Speed.** Case Management copes with thousands of cases, and CRM's possible
  duplicates with tens of thousands of records.

## What comes later

[Parked issues](https://github.com/The-Pixel-Scientists/Fairfold/labels/parked)
cover what is planned and not built yet. Each tool's folder in
[`modules/`](../modules) says what it does and what is still to come.

Whoever hosts an organisation's copy of Fairfold holds its certification, such
as Cyber Essentials, and its data protection impact assessment. The
[hardening checklist](self-hosting/hardening.md) is where to start.

[What v1.2 leaves out](demo/mvp1-known-gaps.md) lists every gap
we know about, in plain words.

## One tool for any funder

Fairfold is not built around one organisation. Stages, scoring criteria,
forms, labels, email templates, reminders, checklists, retention periods and
the words for roles, decisions and statuses are each funder's own to set, with
everyday defaults. Every new feature on this roadmap follows the same rule:
defaults ship, names are never hard-coded.

## What does not change

Whatever moves on this page, these hold:

- People decide. Fairfold never rejects an application, awards a grant or
  makes a payment on its own.
- No AI is built in. Bring your own agent, or don't: every tool works fully
  without one, and one you connect can read, draft and propose changes for a
  person to decide on ([guide](admin/ai-agents.md)).
- Every feature is released to everyone, under the same licence. Nothing is
  held back for paying customers.
- We say what works and what does not yet.

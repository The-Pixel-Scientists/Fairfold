# What v1.2 leaves out

Fairfold v1.2 is twenty-two tools, built and tested on synthetic data, as a
signed release an organisation can install on its own server and domain. Eleven
of them are first versions, new in v1.0, and are marked so below. This page
lists what it does not do yet, in plain words, so nobody mistakes it for more
than it is. Each module's own readme has the same list for that tool, and the
[roadmap](../ROADMAP.md) says when each item is planned.

Some gaps in earlier releases are gone from this list. If you still run one, read
the list it came with:
[v1.1](https://github.com/The-Pixel-Scientists/Fairfold/blob/v1.1.2/docs/demo/mvp1-known-gaps.md)
or [v1.0](https://github.com/The-Pixel-Scientists/Fairfold/blob/v1.0.0/docs/demo/mvp1-known-gaps.md).

## Checks and paperwork

- **Screen readers.** The screen reader script has been run with Orca on
  Linux, not with NVDA on Windows or VoiceOver on macOS. Automated axe checks
  run on every page the tests visit. Neither is enough to claim WCAG 2.2 AA.
  The [register](../accessibility/known-issues.md) lists the faults we know of.
- **Review by a person.** Claude writes most of the code, and a person does
  not review every change ([how that works](../AI-CONTRIBUTIONS.md)). Sign-in
  and row-level security have not had an independent review.
- **Your own paperwork.** Registration with the regulator, a data protection
  impact assessment (there is a [template](../compliance/dpia-template.md)),
  processing agreements with your hosts and suppliers, and your own
  [hardening checklist](../self-hosting/hardening.md).
- **The licence's plugin exception** (AGPL section 7) is not published yet,
  so code contributed before it is not covered by it.

## Two people at once

- **Changing one record at the same time.** Most edit forms tell the second
  person to save that the record has changed, and keep what they typed.
  A tool's settings keep both people's changes, and ask only when both changed
  the same thing. Lists kept apart from the settings, such as a
  programme's stages, do neither: there, the last save wins. No screen shows the two versions side by side.

## By tool

- **Grants.** A programme's set-up file does not hold the board decision
  behind its business case. A later file of past applications and payments
  compares dates, outcomes and amounts only, and adds decisions made since: it
  does not notice a changed answer or title. A ranked community vote is counted
  by points; transferable votes are not offered. Adjusted scores need at least
  three reviewers who have each scored five applications that somebody else scored
  too. A scorecard does not show outcomes against their targets. An agreement
  several people sign makes no signed PDF or certificate, and Fairfold does not
  check that a signer holds the role they give.
- **CRM.** An email dropped onto a record keeps its words and its attachments,
  and not the original file. It sends nothing back to another system. A merge
  cannot be undone where a tool held records of both and joined them into one; the
  review before a merge says so. On the Relationships page, how long is too long
  without speaking cannot be changed. Someone added without an email address who later signs up on
  the portal starts a second record, for staff to merge. An import never changes an
  email address or a registered number already on a record, and cannot
  empty a field.
- **Due Diligence.** No politically exposed person or adverse-media checks.
  Screening reads
  the UK sanctions list only where the operator has set
  `TPS_SANCTIONS_LIST_URL`, and a register lookup works only where its key,
  or for OSCR and CCNI the address of its download, is set. Do not rely on
  screening alone to clear anyone.
- **Forms.** A form on a funder's own website takes no files, and only a form
  that needs no sign-in can go there. The Compose kit and the Helm chart serve
  it; the Google Cloud module and the demo do not yet. Only people
  who sign in can be emailed a receipt, held to one response or put on a
  waiting list, and staff give out each place that comes free by hand.
- **Data Protection.** People send a request from the applicant portal, and
  staff hand them the checked files there. The export never goes to them by
  itself, and its JSON version cannot be handed over on the portal.
  Closed requests and breaches go after six years unless a funder sets its
  own period; that length is our judgement, so ask your adviser. Impact
  assessments and records of processing are kept for good.
- **Reporting.** Personal data goes to a funder's warehouse only if it
  chooses, and then only names, contact details and addresses, without
  anyone's choices about being contacted. A feed to BigQuery or PostgreSQL
  can run within about ten minutes of a change, not the instant one happens,
  and the demo sends to neither. An equality monitoring report counts one
  question for one round, not a programme or a year, and in a small round a
  breakdown hides most of its figures.
- **Payments.** The links to Xero, QuickBooks Online and Sage Intacct have not
  been used with a live organisation. They were tested against stand-ins. The
  records that Xero and QuickBooks get were also tried by hand in their own test
  companies, and Sage Intacct's were not. Matching payments to the bank has not
  been tried on a real bank's file, and looks only at money going out. Other
  accounts packages are linked by a file to import, whose layouts were not tried
  in a live copy of each. Gifts and Gift Aid sent to the accounts have not been
  tried in a live copy of any package. Money owed
  cannot be paid online. Confirmation of Payee waits for a provider. Bank details
  that paid someone are kept through erasure, as the record of where the
  money went, until seven years after the last payment. No funder can change
  that period.
- **Fund Accounting** (first version). What is left in a fund starts from a
  balance someone copies from the accounts, because no package is asked for it,
  and counts only what Fairfold knows of. No accountant has reviewed it.
  The funds an award or a project draws on choose its accounts in the accounts
  package, but moves between budgets are not sent. A fund has one currency.
  Donors whose money a fund holds do not sign in: staff record what they said and
  give them the statement. Charges for looking after a fund are not sent to the
  accounts package, and have one rate, with no bands and no minimum.
- **Activities** (first version). It keeps no invoices and no timesheets, and a
  project has one currency. The headings of its report on charitable
  activities have not been checked by an accountant.
- **Fundraising** (first version). It takes no card or Direct Debit payments. It
  reads them from Stripe, PayPal, GoCardless and giving sites' files, tested
  against stand-ins and never a real account or file. A payment can take a day to
  show. It sends nothing to HMRC: a person copies the claim into HMRC's own
  spreadsheet, and that has not been tried with a real one. Small donations with
  no declaration can be claimed on, apart from those collected in a community
  building.
  Its front page takes about a second with 45,000 gifts.
- **Impact.** A form's answers, or a casework service's numbers, become a
  result only when somebody records them; there is no schedule that does it.
- **Governance.** Trustees answer in the portal what they are asked between
  meetings. They cannot vote there on something raised at a meeting. An interest somebody declares in their own words is checked
  against applications only once staff link it to the organisation's record.
  Safeguarding concerns have no register yet: they wait for records that only
  named people may open.
- **Communications.** The public page of what a funder funds is one page in a
  fixed layout, with the funder's own words, look and choice of what it shows.
  Stories take pictures and not video. The link to Mailchimp was tested against a
  stand-in and not Mailchimp itself. It fills one audience, brings nobody in from
  there, and does not show who opened an email.
- **Integrations.** API clients change organisations, people, CRM records and
  lists, results and events, and only read everything else. Agents read, and
  save drafts for a person to use, and propose six kinds of change for a
  person to decide on. The TypeScript client for developers is in the
  repository and not yet published to a registry. Data comes in from the
  system a funder uses today as CSV files that a person checks, not by itself
  on a timer.
- **Organisation Profile** (first version). An operator makes a charity's
  workspace; there is no sign-up page. The charity and the funder must be on
  the same install, and a profile does not fill in an application's answers.
  In the demo no file is stored, so a profile's documents show their dates
  and versions and cannot be downloaded.
- **Funding Map** (first version). It goes no smaller than a nation or region.
  Whoever runs the install chooses which published files it reads. Funders
  who publish nothing are not on it, so finding no other funder for an
  organisation does not mean it has none. It was tried with a made-up file the
  size of the whole UK set, not the real one. The demo's open grants are invented, and
  its own made-up postcodes are placed by hand.
- **Bid Manager** (first version). It keeps a bid and does not send it: the
  charity sends it the way the funder asks. A bid's owner is emailed before
  its deadline and its reports; funds nobody has started a bid for show on Home
  only. Money in another currency is left out of a total, which says so, until
  the organisation keeps a rate for it. In the demo no
  file is stored, so files on a bid show their names and cannot be downloaded,
  and bids have no history from before the last reset.
- **Volunteers** (first version). How soon a shift
  that moves changes in someone's own calendar is up to that calendar: some take
  a day. Fairfold records that a criminal record check was seen, and never carries one
  out.
- **Field App** (first version). Monitoring visits are the only records it takes out so far. A
  visit is planned in the office first, and work is sent back only while the
  page is open. It runs in the phone's browser: there is no app store version.
- **Recruitment** (first version). Jobs are advertised on your own portal, and Fairfold does
  not post them to jobs websites. Interview times are not sent as calendar
  invitations: each person adds them to their own calendar, or links it. Names are hidden by leaving out names, contact details, files
  and the questions you pick: Fairfold does not read an answer to look for a
  name someone wrote in it, though the portal asks people not to. It ends at an accepted
  offer, with no staff records.
- **Membership** (first version). Payments are recorded by hand, or matched from a
  bank statement's file: nothing is taken by card or Direct Debit, and Fairfold
  does not read a bank account. Prices are one amount, with no VAT worked
  out. Someone who is not a member books a place at a members' event through
  Communications, where there is nothing to pay. The demo has no evidence files
  and no application waiting for a colleague to approve it.
- **Case Management** (first version). Clients have no sign-in of their own.
  Reminders of appointments go by email only, never by text message. Partners refer
  through a form and cannot see what came of it. A copy of a case is read and
  handed over by a person: Fairfold does not black out other people's names.

## Across the platform

- **Single sign-on** works with OpenID Connect providers, such as Microsoft
  Entra ID, Google Workspace and Okta. SAML is built and off by default: the
  operator switches it on, and nobody independent has reviewed it yet. The
  Google Cloud module and the hosted demo have no switch for it. Staff at a
  domain cannot be made to use single sign-on.
- **A portal's own stylesheet** is not tested for accessibility, and the funder
  says so when it publishes one. It does not reach forms shown on other
  websites, emails or documents.
- **Dates, times and numbers** follow the country a funder chooses, and each
  person can choose their own. Every word on the screens is still English, so
  a date in the German format reads "1 April 2027" in words.
- **Restoring a backup** is one command on the Compose kit only. Elsewhere it is
  a list of steps in the [restore runbook](../runbooks/restore.md), and an
  off-site backup cannot be loaded into Cloud SQL.
- **Uploads** stop at 100 MB for a PDF or an image and 50 MB for a Word, Excel
  or OpenDocument file, on application forms and in the import of historic
  files. Documents about a candidate or on a case, and evidence for visits,
  checklists and Impact, stop at 10 MB. An upload that is interrupted by
  closing the page starts again from the beginning.
- **The file store connection** inside a Compose install is not encrypted. It
  runs on the install's own internal network, which only its containers can
  reach, and every request on it is signed. The database's connections are
  encrypted.
- **Where Fairfold connects out to.** The Compose kit's outgoing proxy limits
  that to hosts you list, but it is off by default, and one list serves every
  organisation on the server. The Helm chart has network policies instead,
  which work on addresses and not names.

## What the demo shows

The demo at [demo.fairfold.org.uk](https://demo.fairfold.org.uk/) runs an
invented funder on made-up data, wiped every night. Three things there are
thinner than they look:

- **Communications.** Everyone in the demo has an email address on a domain
  reserved for examples. Mail to one is counted as sent and never handed to a
  mail server, so a mailing there reads as sent and reaches nobody. The mailing
  service it is linked to is a practice one, and it takes no key to a real one.
- **Integrations.** The seeded API client's secret was shown to no one, so
  it cannot be used, and nor can the events system's: make a new client to try
  the API. The seeded webhook
  is paused and points under example.org, so the demo calls no outside
  address. The **Office assistant** agent
  and Callum's connections to it are seeded, but its return address is under
  example.org, so it can never sign in: register a new agent to try agent
  access. What it proposed can be decided on: the next reset puts it back.
- **Due Diligence.** Screening compares names with made-up ones, not the
  UK sanctions list, so nothing it finds or clears on the demo is about anybody
  real.

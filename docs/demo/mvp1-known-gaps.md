# What v1.0 leaves out

Fairfold v1.0 is twenty-two tools, built and tested on synthetic data, as a
signed release an organisation can install on its own server and domain. Eleven
of them are first versions, new in v1.0, and are marked so below. This page
lists what it does not do yet, in plain words, so nobody mistakes it for more
than it is. Each module's own readme has the same list for that tool, and the
[roadmap](../ROADMAP.md) says when each item is planned.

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
  Settings pages, and lists such as reasons and stages, do not: there, the last
  save wins. No screen shows the two versions side by side.

## By tool

- **Grants.** A programme's set-up file does not hold the settings of a
  community vote, or the programme's business case, risks and partners: those
  are set up again by hand. A later file of past applications and payments
  compares dates, outcomes and amounts only, and adds decisions made since: it
  does not notice a changed answer or title. A ranked community vote is counted
  by points; transferable votes are not offered.
- **CRM.** It sends nothing back to another system. A merge cannot be undone
  where a tool held records of both and joined them into one; the review before
  a merge says so. An import never changes a
  person's email address or a registered number already on a record, and cannot
  empty a field.
- **Due Diligence.** No politically exposed person or adverse-media checks.
  Screening reads
  the UK sanctions list only where the operator has set
  `TPS_SANCTIONS_LIST_URL`, and a register lookup works only where its key,
  or for OSCR and CCNI the address of its download, is set. Do not rely on
  screening alone to clear anyone.
- **Forms.** A form on a funder's own website takes no files, and only a form
  that needs no sign-in can go there. The Compose kit and the Helm chart serve
  it; the Google Cloud module and the demo do not yet. There is no waiting
  list: when someone gives up a place, staff mark their response as spam or
  raise the limit. Only people who sign in can be emailed a receipt or held
  to one response.
- **Data Protection.** People send a request from the applicant portal, but
  the export does not come back to them there: staff check it and send it.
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
- **Payments.** The link to Xero was tested against a stand-in, not a live
  organisation, and other accounts packages are linked by a file
  to import, whose layouts were not tried in a live copy of each. Money owed
  cannot be paid online. Confirmation of Payee waits for a provider. Bank details
  that paid someone are kept through erasure, as the record of where the
  money went, and nothing yet deletes them once that record's time is up.
- **Fund Accounting** (first version). It holds no income and no fund balances.
  The funds an award or a project draws on choose its accounts in the accounts
  package, but moves between budgets are not sent. A fund has one currency.
- **Activities** (first version). It keeps no invoices and no timesheets, and a
  project has one currency. The headings of its report on charitable
  activities have not been checked by an accountant. Purchases are not in the
  warehouse snapshot.
- **Fundraising** (first version). It takes no card or Direct Debit payments and
  sends nothing to HMRC: a person copies the claim into HMRC's own spreadsheet,
  and that has not been tried with a real one. The Gift Aid Small Donations
  Scheme is not covered. The shared record needs an email address for a person,
  so a donor without one cannot be named on a gift or have Gift Aid claimed.
  Its front page takes two or three seconds with 45,000 gifts.
- **Impact.** A progress report's form can ask for indicators; a survey or a
  public form in Forms cannot yet.
- **Governance.** Trustees read their papers in the portal and cannot vote or
  comment there. An interest somebody declares in their own words is checked
  against applications only once staff link it to the organisation's record.
  Safeguarding concerns have no register yet: they wait for records that only
  named people may open.
- **Communications.** The public page of what a funder funds is one page in a
  fixed layout, with the funder's own words, look and choice of what it shows.
  Stories take pictures and not video.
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
- **Funding Map** (first version). It goes no smaller than a nation or region, and
  reads JSON and CSV, not the spreadsheets most single funders publish. Funders
  who publish nothing are not on it. The demo's open grants are invented, and
  its own made-up postcodes are placed by hand.
- **Bid Manager** (first version). It keeps a bid and does not send it: the
  charity sends it the way the funder asks. A bid's owner is emailed before
  its deadline and its reports; funds nobody has started a bid for show on Home
  only. Money in other currencies is counted and not added up. In the demo no
  file is stored, so files on a bid show their names and cannot be downloaded,
  and bids have no history from before the last reset.
- **Volunteers** (first version). An expense claim takes no receipts. Someone can add
  their shifts to their own calendar, and adds a shift again if it moves. Records are kept until the person is erased, with no
  retention period of their own. Fairfold records that a criminal record
  check was seen, and never carries one out.
- **Field App** (first version). Monitoring visits are the only records it takes out so far. A
  visit is planned in the office first, and work is sent back only while the
  page is open. It runs in the phone's browser: there is no app store version.
- **Recruitment** (first version). Jobs are advertised on your own portal, and Fairfold does
  not post them to jobs websites. Interview times are not sent as calendar
  invitations: each person adds them to their own calendar. Names are hidden by leaving out names, contact details, files
  and the questions you pick: Fairfold does not read an answer to look for a
  name someone wrote in it, though the portal asks people not to. References
  are recorded as seen, and are not collected here. It ends at an accepted
  offer, with no staff records.
- **Membership** (first version). Payments are recorded by hand, one by one or several
  together: nothing is taken by card or Direct Debit, and a bank statement
  cannot be brought in from a file. Prices are one amount, with no VAT worked
  out. Someone who is not a member books a place at a members' event through
  Communications, where there is nothing to pay. Records are kept until the
  person is erased, with no retention period of their own. The demo has no
  evidence files and no application waiting for a colleague to approve it.
- **Case Management** (first version). Clients have no sign-in of their own, no
  reminders are sent, and an appointment added to a calendar does not move there
  by itself. Partners refer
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
- **Emergency access.** Each use of it is kept with the reason sealed, and
  nothing yet deletes the record once its keeping time is up.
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
  mail server, so a mailing there reads as sent and reaches nobody.
- **Integrations.** The seeded API client's secret was shown to no one, so
  it cannot be used, and nor can the events system's: make a new client to try
  the API. The seeded webhook
  is paused and points under example.org, so the demo calls no outside
  address. The **Office assistant** agent
  and Callum's connections to it are seeded, but its return address is under
  example.org, so it can never sign in: register a new agent to try agent
  access. What it proposed can be decided on: the next reset puts it back.
- **Due Diligence.** Screening records "no list" until the demo's sanctions
  list address is set.

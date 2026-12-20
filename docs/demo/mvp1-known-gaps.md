# What the first release leaves out

The first release is a whole funding round on synthetic data, run on a laptop
with `pnpm stack`. It is pre-release software and holds no real personal data.
This page lists what it leaves out, in plain words, so nobody mistakes it for
finished.

Everything here is debt. **Fix the faults and clear the staging list before
anyone real uses a staging site, and clear every list before the first
compliance gate** (the penetration test, Cyber Essentials Plus, the data
protection impact assessment, data processing agreements and the audits). The
release was brought forward to the end of October 2026, and the things below
were cut or left to make that date.

## Faults found while checking the demo

These work wrongly today. Each has a way round for the demo, and each needs a
fix.

- **Board packs cannot be asked for.** Their routes are described but the API
  does not register them, and there is no PDF renderer for the job to use.
  The CSV export of a saved view, subject access and audit log exports work,
  and their files download from `/console/files/:fileId` for the member who
  asked, while the request is unexpired and they still hold the permission.
- **`pnpm tenant:create` does not reach the stack.** It works on the database
  that `pnpm dev` uses. The stack's database is on a network only its
  containers can reach, so a funder in the stack comes from `pnpm stack seed`.
- **Only one machine type has been tried.** Every command in the quickstart and
  the demo ran from Git Bash on Windows 11. Linux and macOS have not been tried.

## What the wave 1 tools leave out

CRM, Due Diligence, Forms, Data Protection and Reporting are served by the API
and open on a funder that has switched them on (see
[the demo guide](mvp1-demo.md#the-wave-1-tools)). They are not finished:

- **CRM.** Any merge can be undone, and undoing it puts back the list
  memberships and reopens the possible-duplicate flags it closed. Importing
  organisations or people from a CSV file works, from
  **Import records** in the CRM section, and so does changing a record's
  details, or adding, verifying or removing an identifier, from its page. A
  verified identifier cannot be removed; changing its number clears the
  verification first.
- **Due Diligence.** The worker now downloads the sanctions list each morning
  and loads it as a new version, but only where `TPS_SANCTIONS_LIST_URL` is
  set. The demo cell takes it as `TPS_DEMO_SANCTIONS_LIST_URL`; until that
  is set there, every run records "no list".
  It reads the official UK Sanctions List CSV as published, so an operator
  can point it at the CSV link on GOV.UK. Do not rely on screening to clear
  anyone. Registry lookups
  work only for a register whose key the operator has set.
- **Forms.** Forms, their submitted responses and the answers to public
  and internal questions reach the warehouse snapshot; personal answers stay
  out. A form cannot yet be embedded on a funder's own website.
- **Data Protection.** The tool answers requests and runs erasure only when a
  named person chooses to, by design. Exports now expire after 7 days (see
  below). Requests arrive by hand, not from the applicant portal; nothing
  reminds anyone of a deadline except the overview. The request clock counts
  weekends and the days off a funder records in settings; the demo funder has
  the bank holidays in England and Wales.
- **Reporting.** Reports, dashboards, the snapshot, scheduled feeds to a
  funder's own warehouse and the prepared files for regulators work. A named
  person must still check and submit each file, by design. The demo seeds no
  equality monitoring answers, so its monitoring reports have nothing to
  count: the wave 1 scenario (`pnpm db:seed wave1`) has them.
- **Across the tools.** Consent-checked sending is used by Communications
  alone, and Payments is the one tool with an approval workflow.

## What the demo shows of the wave 2 tools

Payments, Impact, Governance, Communications and Integrations have first
versions, switched on in the demo with invented rows to read. Three things
there are thinner than they look:

- **Payments.** Two instalments wait to be paid, but no payee has bank
  details: the API seals them with a key the demo's data never holds. Add
  them as the grant manager, approve them as the administrator, and the
  rest of a payment run follows.
- **Communications.** The mailing marked as sent was never sent. Until the
  hosted demo's relay password is set (see the demo cell's guide), a new
  mailing ends with every delivery failed; once it is, **Try failed emails
  again** sends them.
- **Integrations.** The API client's secret was shown to no one, so it
  cannot be used; make a new client to try the API. No webhook is set up,
  so the demo calls no outside address.

## Clear before anyone real uses staging

### Sign-in and accounts

Passkeys, backup codes, an optional authenticator app for applicants,
changing an email address, the breached-password check, device cookies for
the sign-in limits, rate limits on the public and sign-in routes, and the
replay, re-encryption and deactivation runbooks are built. Still to do:

- Signing in through a funder's own provider (OpenID Connect and SAML single
  sign-on). The routes are described and the tables exist, but the API serves
  neither the sign-in nor the settings yet, so **Settings** shows no
  **Single sign-on** tab until it does.
- A second, unhurried security pass over sign-in and row-level security.

### Running it

- **Staging.** There is no staging site. The managed-service set-up on Google
  Cloud, the backup and hosting-target decisions (ADRs 0011, 0012 and 0015) and
  a way to run the database scripts against a managed database that gives no
  superuser are all still to do.
- **Encryption in transit.** The stack serves plain HTTP, and the migration job
  and database scripts connect to the database without TLS. They are safe only
  on the stack's own private network. Do not point them at a database server
  anywhere else.
- **Backups, runbooks, dashboards and the off-site copy** for the managed
  service. The stack has none.
- **Guides:** an administrator's guide, a hardening guide, and an upgrade path
  (there are no release versions yet).
- **Egress.** Compose cannot filter what leaves a container. A host firewall
  rule or egress proxy is needed.
- **The worker.** It runs in the stack and does the nightly retention sweep,
  the file scans, the idempotency purge, the export jobs, the release emails
  and the daily sanctions list download. The incremental warehouse feed still
  waits for it.

### Files

Uploads are scanned by ClamAV inside the request and stored only when clean,
behind the nginx reverse proxy, with upload limits per member and per network address.
A nightly job removes withdrawn and refused files and objects no row points
at, and scans withheld files again under newer signatures. A clean file is
scanned again when someone downloads it under newer signatures than its last
scan, as ADR 0030 chose; a file nobody opens is not rescanned. Erasure clears
a file's content. Still to do: uploads straight to storage for files larger
than 10 MB.

## Clear before the first compliance gate

### Data protection

- **Retention.** A nightly job (about 03:30 UK time) deletes or anonymises
  data past its period, form responses included, and records what it did.
- **Subject access and erasure.** A named person can export and erase one
  person's data (see [retention and subject access](../admin/retention-and-subject-access.md)).
  An export file is deleted when its request expires, 7 days after it is made.
  What is left open is the decision on erasing audit data, and the audit
  events carrying a data subject in every module.
- **Classification by subject.** Each classified table should record which
  person or organisation a row is about, so subject access, erasure and export
  are generated from the map across modules.
- **Form answers.** One column holds all of an application's answers, mixing
  internal and personal values. Each answer needs its own classification from
  the pinned form version.
- **Personal data in the warehouse.** The snapshot holds none. A funder
  switching it on needs guidance on erasure in downstream copies first, and
  that option is off by default.
- **Publishing the plugin exception** to the licence (AGPL section 7), before
  the first outside contribution. Code contributed before then is not covered.

### Data out

- **360Giving.** The file is checked against our own description of the
  standard's fields, not the official schema. The grant title is the round's
  title and the description is the programme's summary, so no applicant text is
  published. Only identifiers staff have verified are published. A recipient
  with none goes out under the funder's own prefix and is listed after the
  export, so staff can verify its number from the organisation's CRM page.
- **Exports run inside the request** and are capped. The warehouse snapshot is
  limited to 50 MB. Larger ones need a job.
- **Board packs, scheduled and incremental feeds, and a live BigQuery feed**
  are not built. The snapshot is the only way to the warehouse. A saved view
  exports as CSV through a job, with its own 20,000-row limit.

### Grants features

- A programme's set-up file holds its texts, emails, rounds, stages, rubrics
  and forms. Labels, saved views, reminders and reviewer assignments are not
  in it and are set up again by hand.
- Grants outside the UK. An organisation can now have an address in any
  country, with no postcode where the country has none, and a number from any
  register on the [org-id.guide](https://org-id.guide/) lists. Fairfold checks
  a UK register's numbers in full but only the shape of anyone else's. The
  countries where the work happens or that benefit, and amounts in any
  currency but pounds, are still to build.
- Several kinds of review. Each stage holds one kind of review with its own
  criteria and due date, so an application gets different kinds of review
  one stage after another, not side by side at the same stage. The rubric
  page offers five defaults, whose labels a funder changes under
  **Settings**, **Wording**, and takes any other kind the funder names. A
  funder's own kind is shown from the name it was given (`site_visit` shows
  as "Site visit") and cannot yet be reworded afterwards. Every kind is
  scored against weighted criteria; questions answered only in words, and
  reminders to reviewers who are past the due date, are still to build.
- Budgets and payments. A round can ask applicants for a project budget,
  which they enter in the portal before they submit, or leave it to staff,
  who enter a submission's budget and payment schedule in the console.
  Applicants cannot yet report spending through the portal, and a round
  whose form already has a budget table should not ask twice. Budget
  categories are each funder's own words, not a fixed list. Amounts are in
  pounds only. Budget lines and a released award's instalments reach the
  warehouse snapshot, and a programme's set-up file carries whether each
  round asks for a budget. An instalment sent to Payments shows in
  the snapshot as sent, without the day the bank paid: Payments has no
  warehouse tables yet.
- Progress reports. A report is written text of up to 1,800 characters,
  sent as a message on the application, with no form of its own questions
  and no attachments. Each round sets the overdue ladder's days on its form
  (14 before and 28 after the due date unless changed). Reminders go when a
  member presses Send a reminder: Fairfold does not yet send them on a
  schedule by itself, or tell the grants team when a report reaches the
  escalate step.
- Per-funder classification of fields.
- Full custom CSS for the portal. The stylesheet changes design values only
  (see the [funder stylesheet guide](../self-hosting/funder-stylesheet.md)).
  Only two fonts are allowed, and each further font needs its licence checked.

### Quality and assurance

- A manual accessibility audit, and an external one. Automated axe checks run
  on every page the demo visits, which is not enough to claim WCAG 2.2 AA.
- A screen reader check by hand (NVDA on Windows, VoiceOver on macOS).
  Moving to a new page moves focus to its heading and also announces the page
  title, which may be read twice.
- Journeys in Firefox and Safari. The end-to-end journeys run in Chromium only.
- Acceptance in a staging site, and a second engineer's approval, which the
  definition of done for the first version asks for. The release has neither.
- The penetration test, Cyber Essentials Plus, the data protection impact
  assessment, data processing agreements and the audits. These run as a
  separate track.

## What the release is

The release proves that one funding round runs end to end, that each funder's
data stays apart, and that the data can leave. It does not prove that it is
ready for real people's data. Where this page and the quickstart disagree about
what is safe to do, believe the quickstart: do not put live personal data in the
stack.

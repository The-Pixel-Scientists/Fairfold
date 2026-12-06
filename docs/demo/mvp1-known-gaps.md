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

- **An administrator cannot choose a round for the 360Giving file.** Choosing
  what to download needs the Programme manager role as well as the
  Administrator role, and the seeded administrator has only the first. The
  route itself needs only the export permission. The demo gets round it by
  inviting a colleague who has both roles.
- **The CSV export and board packs cannot be asked for.** Their routes are
  described but the API does not register them, and the board pack job does
  not run in the worker yet. Subject access and audit log exports work, and
  their files download from `/console/files/:fileId` for the member who asked,
  while the request is unexpired and they still hold the permission.
- **`pnpm tenant:create` does not reach the stack.** It works on the database
  that `pnpm dev` uses. The stack's database is on a network only its
  containers can reach, so a funder in the stack comes from `pnpm stack seed`.
- **A new application in a round with a monitoring form can pin the wrong
  form.** A round's equality monitoring questions are a second published form
  version. The programme pages that start a new application, and the public
  list of open rounds, still pick a round's latest published version, so they
  can pick the monitoring form. The `wave1` scenario sets one on
  Linnetford's closed rounds, which take no new applications, so the demo is
  not affected. Do not set one on a round that is open.
- **Setting up an authenticator app has no QR code.** The set-up key is shown
  as text to type in, and a link opens the app on the same device.
- **Only one machine type has been tried.** Every command in the quickstart and
  the demo ran from Git Bash on Windows 11. Linux and macOS have not been tried.

## What the wave 1 tools leave out

CRM, Due Diligence, Forms, Data Protection and Reporting are served by the API
and open on a funder that has switched them on (see
[the demo guide](mvp1-demo.md#the-wave-1-tools)). They are not finished:

- **CRM.** A member cannot import contacts from a CSV file: no route takes the
  upload. The file service can store a CSV for the import purpose, and the
  import's parse job and tests are built, but the four import routes are in
  `crmWithImportRoutes`, which is not in the module list yet. A merge cannot be
  reversed: the schema keeps no record of the rows a merge moved.
- **Due Diligence.** Screening has no sanctions list to compare against. The
  list is not downloaded and nothing loads it, so every run records "no list".
  Do not rely on screening to clear anyone. Registry lookups work only for a
  register whose key the operator has set.
- **Forms.** Nothing from a form reaches the warehouse yet. Expired responses
  are not deleted automatically.
- **Data Protection.** The tool answers requests and runs erasure only when a
  named person chooses to. Exports now expire after 7 days (see below).
- **Reporting.** The snapshot and the prepared files for regulators work. A
  named person must still check and submit each file.
- **Across the tools.** Consent-checked sending has no running path that calls
  it, and no module ships an approval workflow.

## Clear before anyone real uses staging

### Sign-in and accounts

- Signing in with a passkey, or through a funder's own provider (OpenID Connect
  and SAML single sign-on).
- Backup codes. Lose the authenticator app and the account is locked.
- Changing the email address on an account.
- A check of new passwords against known breaches. A list of common passwords
  is built in, but nothing is checked online, because that needs the platform
  to make outbound requests, which it does not yet.
- Device cookies for the sign-in rate limits, and an authenticator app offered
  to applicants. Today only staff and reviewers need a code.
- A command that replays audit events from the copy kept in the auth schema,
  and its alert.
- A command that re-encrypts stored secrets when a key changes.
- A runbook for deactivating an account.
- Rate limits on the public and sign-in routes, before the API faces the
  internet.
- A second, unhurried security pass over sign-in and row-level security,
  planned for the first week of November.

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
  the file scans, the idempotency purge and the export jobs. Moving release
  emails off the API's request and the incremental warehouse feed still wait
  for it.
- **Health checks inside the images** for hosts other than Compose.

### Files

Uploads are scanned by ClamAV inside the request and stored only when clean.
Still to do:

- a reverse proxy in front of the API;
- upload rate limits;
- rescanning stored files as the virus signatures update;
- a sweep that removes withdrawn and refused files and orphaned objects;
- erasing the content of a file;
- uploads straight to storage for files larger than 10 MB.

## Clear before the first compliance gate

### Data protection

- **Retention.** A nightly job (about 03:30 UK time) deletes or anonymises
  data past its period and records what it did. Forms responses are not
  covered yet: an operator must delete expired ones.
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
- **The submission snapshot.** An application points to the organisation's
  current details, not to a snapshot of what they were at submission. A copy at
  submission time is needed.
- **Personal data in the warehouse.** The snapshot holds none. A funder
  switching it on needs guidance on erasure in downstream copies first, and
  that option is off by default.
- **Publishing the plugin exception** to the licence (AGPL section 7), before
  the first outside contribution. Code contributed before then is not covered.

### Data out

- **360Giving.** The file is checked against our own description of the
  standard's fields, not the official schema. The grant title is the round's
  title and the description is the programme's summary, so no applicant text is
  published. Recipient identifiers are the ones applicants typed, and nobody has
  verified them: the export lists them. Publishing only verified identifiers
  waits for staff to verify them.
- **Exports run inside the request** and are capped. The warehouse snapshot is
  limited to 50 MB. Larger ones need a job.
- **CSV export, board packs, scheduled and incremental feeds, and a live
  BigQuery feed** are not built. The snapshot is the only way to the warehouse.

### Grants features

- Messaging between funder and applicant, notes, saved views, owners and
  labels on applications.
- Reminders, and a test send of the outcome emails.
- Exporting and importing a programme's configuration as a file.
- Browsing programmes before signing in. Applicants must have an account first.
- Audit log search, and export of the log.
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

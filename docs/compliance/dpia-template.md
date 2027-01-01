# DPIA template for a self-hosted deployment

Use this template to write the data protection impact assessment (DPIA) for
your own deployment. A DPIA is yours. The project cannot write it for you,
because the risks depend on whose information you hold, what you ask them and
where you host. This template gives you the software's side: what personal
data it holds, why, for how long and how a person's rights are met.

Fields to complete are marked **[Complete]**. Delete this paragraph and the
guidance notes when you publish. Nothing here is legal advice. Ask your data
protection officer or solicitor to confirm every lawful basis.

## 1. About this assessment

| Field | Entry |
| --- | --- |
| Organisation (the controller) | **[Complete]** |
| Deployment name and address | **[Complete]** |
| Version of the software | **[Complete]** (record the release tag) |
| Tools switched on | **[Complete]** (the platform and party records are always present; every other tool is off until an administrator switches it on) |
| Assessor and date | **[Complete]** |
| Data protection officer's advice | **[Complete]** |
| Next review date | **[Complete]** |

## 2. Why a DPIA is needed

**[Complete]** Say why you are doing one. Reasons often include: you hold
information about people applying for money, you may hold special category
data (equality monitoring answers, health information in an application),
and you make decisions that affect people.

## 3. What the processing is

**Nature.** **[Complete]** Say which tools you use and for what. Grants runs a
funding round: programme set-up, an applicant portal, eligibility, assessment,
private decisions, release and data export. Bid Manager, Organisation Profile
and Funding Map help a charity apply for funds. Other tools cover contacts, due
diligence, payments, volunteers, members, casework and more: see
[what each one holds](README.md#pages).

**Scope.** **[Complete]** Number of people a year (applicants, volunteers,
members, clients), regions, how long you keep data.

**Context.** **[Complete]** Who the people are, whether any are
children or vulnerable, and what they expect.

**Purpose.** **[Complete]**

## 4. Data flows

The table below comes from the software's records of processing, built from
the field classification map in `packages/db/src/records-of-processing.ts`.
It describes v1.2.4 and every tool in it: 537 tables. Take out the rows for
tools you do not switch on. If you run a later release, read this page at that
release's tag, because it may add tables.

"Highest sensitivity" is the most sensitive value any column in those tables
can hold. "Processor roles" are the kinds of service involved. You name them
in section 6.

| Purpose | Highest sensitivity | Who the data is about | Proposed lawful bases | Processor roles |
| --- | --- | --- | --- | --- |
| Account security (sign-in, sessions, authenticator apps) | Personal | Applicants, reviewers, staff, visitors | Contract; legitimate interests | Hosting, backup, email |
| Running the organisation (members, invitations, settings; governance, bids, organisation profiles, API clients) | Personal | Applicants, applicant contacts, reviewers, staff | Contract; legitimate interests | Hosting, backup, email |
| Shared record of organisations and people, with CRM (relationships, consent, interactions) | Personal | Applicants, applicant contacts, reviewers, staff | Legal obligation; legitimate interests | Hosting, backup, email |
| Programme administration (programmes, rounds, forms, stages; the Funding Map, and who else funds an organisation) | Internal | None directly | Contract; legitimate interests | Hosting, backup |
| Grant applications (answers, files, messages, notes, references, adjustments, monitoring answers) | Special category (explicit consent; substantial public interest) | Applicants, applicant contacts, referees, reviewers, staff | Consent; contract; legal obligation; legitimate interests | Hosting, backup, email |
| Assessment (scores, assignments, conflicts, eligibility) | Personal | Applicants, reviewers | Contract; legitimate interests | Hosting, backup |
| Decisions (outcomes, reasons, feedback, decision emails, agreements and who signed them, community votes) | Personal | Applicants, applicant contacts, visitors | Contract; legitimate interests | Hosting, backup, email |
| File storage | Personal | Applicants, reviewers, staff | Contract | Hosting, backup, malware scanning |
| Audit (who did what, and when) | Personal | Applicants, applicant contacts, reviewers, staff, visitors | Legitimate interests | Hosting, backup |
| Background jobs | Personal | Applicants, applicant contacts, reviewers, staff | Legitimate interests | Hosting, backup |
| Service reliability (rate limits, repeat-request keys) | Personal | Applicants, reviewers, staff, visitors | Legitimate interests | Hosting, backup |
| Due diligence (checklists, registry lookups, ratings) | Personal | Applicants, applicant contacts, organisation officers | Legitimate interests | Hosting, backup |
| Sanctions screening | Personal | Applicants, applicant contacts, listed persons, organisation officers | Legal obligation | Hosting, backup |
| Grant monitoring (visits, progress reports, outcomes, reports, ratings) | Special category (explicit consent) | Applicants, applicant contacts, staff | Contract; legal obligation; legitimate interests | Hosting, backup |
| Form responses | Special category (explicit consent) | Applicants, visitors | Legitimate interests | Hosting, backup |
| Data protection (rights requests, breaches, legal holds) | Special category (legal claims) | Applicants, applicant contacts, reviewers, staff | Legal obligation | Hosting, backup, malware scanning |
| Payments | Personal | Applicants | Contract | Hosting, backup |
| Communications (mailings, events, stories, the link to a mailing service) | Personal | Applicants, applicant contacts | Consent; legitimate interests | Hosting, backup, email, mailing service |
| Fund accounting (funds, balances, charges, what a donor said about an award) | Personal | Donors | Legal obligation | Hosting, backup |
| Volunteering | Personal | Volunteers | Legitimate interests | Hosting, backup, email, malware scanning |
| Recruitment | Special category (explicit consent) | Candidates, referees | Consent; legitimate interests | Hosting, backup, email, malware scanning |
| Membership | Personal | Members | Contract; legitimate interests | Hosting, backup, email, malware scanning |
| Casework | Special category (substantial public interest) | Clients, clients' contacts, staff | Legitimate interests | Hosting, backup, email |
| Charitable activities (projects, buying, contracts) | Personal | Applicants, suppliers | Legitimate interests | Hosting, backup |
| Fundraising (gifts, payments received, pledges, Gift Aid) | Personal | Donors | Legal obligation; legitimate interests | Hosting, backup, email |

Notes on the table:

- A mailing service is a processor only if you
  [link your own](../admin/mailing-service.md). Mailchimp keeps the email
  addresses, names and tags it is sent in the United States. **[Complete]** If
  you link it, record the transfer, what it rests on and who agreed it.
- The lawful bases are proposals in the software's map. Confirm or change
  each one for your organisation. **[Complete]**
- Special category data sits in the rows marked so, with the condition the map
  proposes in brackets. In Grants that is equality monitoring answers,
  application answers and progress reports (explicit consent) and reasonable
  adjustments (substantial public interest). Forms, Recruitment, Case Management
  and Data Protection can hold it too.
  **[Complete]** Record your Article 9 condition and your appropriate policy
  document.
- Data categories the software holds are identity, contact details, financial
  details (for example a payee's bank account), online identifiers (for example
  an IP address held with a session) and other.

### Data you add yourself

**[Complete]** List data you add that the software does not classify: free
text in your own forms, uploaded documents, email templates and notes.

## 5. How long data is kept

The map gives every column a retention rule. In plain English:

| Data | Kept for |
| --- | --- |
| Sessions, device records and sign-in counters | Short, fixed periods: from one day to 366 days. Session network details go with the session, at most 90 days after it ends. |
| Account data | While the account exists. |
| Programme, application, assessment, decision, file and party data | While your account exists, unless your retention policy or an erasure request ends it sooner. **[Complete]** your policy periods. |
| Audit events | At least 365 days, a platform minimum that nobody can lower. Rows past their date are removed by one named function, which writes its own audit event. |
| Background job records | Seven days after the job completes. |
| Due diligence lookups and screening records | Officers' names 12 months. Lookups, screening, decisions and ratings six years. Neither can be changed ([Due Diligence](modules/assure.md)). |
| Form responses | As long as each form's own setting says. |
| Volunteers, members and candidates | The time you set in that tool. **[Complete]** |
| Who made a payment read from a payment service | Emptied once it is recorded as a gift, 90 days after it is found not to be one, or 365 days if nobody has said. |
| Bank details no longer paid to | Seven years after the last payment, or a year if none was made. |
| Backups | **[Complete]** Your backup schedule. The recommended design keeps daily copies for 35 days. |

Retention is yours to set within the platform's limits. See
[Retention and subject access](../admin/retention-and-subject-access.md).

## 6. Who else sees the data

List every processor and sub-processor you use. The software's map names
only the roles.

| Role | Provider | Country | Contract in place | Notes |
| --- | --- | --- | --- | --- |
| Hosting (compute and database) | **[Complete]** | **[Complete]** | **[Complete]** | |
| File storage | **[Complete]** | **[Complete]** | **[Complete]** | |
| Backup | **[Complete]** | **[Complete]** | **[Complete]** | |
| Email sending | **[Complete]** | **[Complete]** | **[Complete]** | |
| Malware scanning | Runs as a container beside the API, so usually your own host | **[Complete]** | **[Complete]** | |
| Mailing service, if you link one | Mailchimp | United States | **[Complete]** | Only people who agreed are sent to it |
| Sign-in provider, if you use single sign-on | **[Complete]** | **[Complete]** | **[Complete]** | |
| Other | **[Complete]** | **[Complete]** | **[Complete]** | |

International transfers: **[Complete]**.

## 7. How people's rights are met

| Right | What the software does | What you do |
| --- | --- | --- |
| Be informed | Nothing. | Publish a privacy notice. **[Complete]** |
| Access | The subject access function finds a person's data through the classification map and exports it. Equality monitoring answers are in a separate output. | Verify the requester and send the export within one month. |
| Correction | Staff correct records, and history is kept. | Decide who may correct what. |
| Erasure | Erasure runs across modules from the map. Audit events keep ids and codes only, never personal values. | Decide each request, and tell people that copies in backups expire on schedule. |
| Restriction and objection | Data Protection logs the request with its deadline. No switch stops a record being used. | Handle by process. **[Complete]** |
| Portability | Exports are available to administrators. | Decide what you provide. |
| Automated decisions | None. No code path may reject, award or pay without a named user action. | State this in your notice. |

The map gives each table that holds something about a person a path to that
person, and subject access and erasure follow it. Six tables are marked as
linked to nobody, each with its reason, such as a counter that limits sign-in
attempts. See [Retention and subject access](../admin/retention-and-subject-access.md).

## 8. Equality and monitoring data

The software's rules for equality data are in
[ADR 0032](../adr/0032-equality-and-monitoring-data.md). Check them against
the release you run, because the ADR is still proposed:

- Monitoring questions are optional, each has "Prefer not to say", and there
  are no free-text questions.
- Answers are stored apart from the application. Nobody who assesses or
  decides applications can see whether an applicant answered.
- Staff see counts only. A suppression rule hides small groups so no one can
  be singled out.
- Answers never go to the data warehouse.

**[Complete]** Say how you will use the counts and who may read them. See
[Equality monitoring](../../modules/grants/docs/equality-monitoring.md).

## 9. Risks

For each risk, rate the likelihood and the severity, record your controls
and the risk that remains. The third column suggests the software's controls
to cite. **[Complete]** the ratings and your own measures.

| Risk | Software controls to cite | Your measures and rating |
| --- | --- | --- |
| One funder sees another's data | Row-level security on every tenant table and a cross-tenant denial test for each: [control mapping](control-mapping.md) | **[Complete]** |
| Someone signs in who should not | Required MFA for staff and reviewers, rate limits, session timeouts | **[Complete]** |
| An applicant learns a decision early | Decisions are private until a separate release step | **[Complete]** |
| Special category data is seen by the wrong person | Separate storage and access rules for monitoring answers; adjustments visible only where needed | **[Complete]** |
| Personal data stays too long | Retention rules and the purge function | **[Complete]** |
| An upload carries malware | ClamAV scan before storage | **[Complete]** |
| Data is lost | Encrypted nightly snapshots and a restore runbook | **[Complete]** (record your restore test) |
| Data leaves through logs or exports | Logs hold ids and codes; exports need permissions and are audited | **[Complete]** |
| A breach is not reported in time | The [incident runbook](../runbooks/incident.md) with the 72-hour route | **[Complete]** |
| Staff misuse records | Audit log of reads of sensitive records | **[Complete]** |

## 10. Sign-off

| Item | Entry |
| --- | --- |
| Measures approved by | **[Complete]** |
| Residual risks approved by | **[Complete]** |
| Data protection officer's advice, and whether you followed it | **[Complete]** |
| Consulted the ICO? | **[Complete]** (needed if a high residual risk remains) |
| Review trigger and date | **[Complete]** |

# Fairfold: V1 Development Plan

Aaron Gardner, 26 September 2026

## October 2026 update

3 October 2026. This note records what changed after the plan below was written. Where it differs from the plan, this note applies. The product is now called Fairfold, the first tool in the Fairfold suite. The rest of this plan still says Fairfold.

### The first milestone moves up

Milestone M3, a full funding round on synthetic data, is now due at the end of October 2026. It was due at the end of sprint 10. It runs on the local stack (the whole platform in containers on one machine, started with `pnpm stack`), not in staging. Gate 1 compliance (penetration test, Cyber Essentials Plus, DPIA, data processing agreements and audits) stays a separate track and is not part of this milestone. Live applicant data still waits for Gate 1.

### What the milestone includes, and what waits

The round runs from programme set-up to released decisions and data export. By epic:

| Epic            | Included in the October milestone                                                                                                                                         | Waits until after it                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| E1 Platform     | Automated checks in CI (database, browser journeys, accessibility); `pnpm dev`; `pnpm stack`                                                                              | Staging on Google Cloud; Helm chart                                                                                          |
| E2 Identity     | Email-first sign-up, passwords, authenticator-app codes for staff, session timeouts, signing in again before release, roles, switching tenant; invitations if time allows | SSO, passkeys, backup codes, password reset, changing email, breached-password check, remembered devices, MFA for applicants |
| E3 Governance   | Audit events for changes, decisions, permission changes and sensitive reads; the audit log screen; every database column classified                                       | Retention deletion, subject access requests, erasure, classification per tenant, audit search and export                     |
| E4 Set-up       | Programmes, rounds, stages, rubrics, email templates and their change history                                                                                             | Export and import of configuration                                                                                           |
| E5 Forms        | Every field type except file upload; sections, conditions, required answers, word limits, eligibility questions, fields hidden from reviewers; preview; locked versions   | File upload                                                                                                                  |
| E6 Portal       | Programmes after sign-in, eligibility, autosave, review page, submit, withdraw, status                                                                                    | Browsing before sign-in, messaging, manual accessibility audit                                                               |
| E7 Triage       | Eligibility results, filtered list, detail with history, moving applications to the next stage in bulk                                                                    | Saved views, owners, labels, notes, messages                                                                                 |
| E8 Assessment   | All of it: pools, manual and automatic assignment, conflicts, blind review, scoring, score spread                                                                         | Nothing                                                                                                                      |
| E9 Decisions    | Single and bulk decisions, private until released, release emails from templates, preview                                                                                 | Test send, reminders                                                                                                         |
| E10 Data out    | 360Giving export; warehouse snapshot, one file that loads into any PostgreSQL                                                                                             | CSV of saved views, board packs, scheduled and incremental feeds, BigQuery                                                   |
| E11 Design      | Components, accessibility checks in CI, tenant theming (logo, brand colour, preset)                                                                                       | External accessibility audit (Gate 1)                                                                                        |
| E12 Operability | Self-hosting quickstart                                                                                                                                                   | Backups, runbooks, dashboards                                                                                                |
| Suite           | Party core, a per-tenant switch for Grants, the shared warehouse's agreed shape                                                                                           | CRM, direct charitable activities (DCA), finance                                                                             |

### The suite and the party core

Fairfold is the first tool in a suite that shares one warehouse. Each tool is a module with its own schema and published contracts, in one repository and one deployment. Every deployment includes every module.

The party core is now in V1: organisations, people, the relationships between them, and consent. It is the first part of the suite's own CRM, and the one record of each organisation and person that every module uses. Grants keeps applicants' organisations and contacts there. The rest of the CRM comes after the October milestone, and the suite builds it rather than adopting Twenty. These decisions are proposed until accepted:

- [ADR 0016](adr/0016-modular-suite-and-shared-warehouse.md), proposed: the modular suite and shared warehouse.
- [ADR 0017](adr/0017-bespoke-crm-party-core.md), proposed: the party core.
- [ADR 0019](adr/0019-tenant-addresses-public-pages-and-theming.md), proposed: tenant addresses, public pages and theming.
- [ADR 0020](adr/0020-release-emails-without-a-worker.md), proposed: release emails sent by the API, without a worker.

### Known debt

The October milestone does not meet two items in the definition of done below. Both are known debt, to clear before staging and Gate 1:

- Acceptance criteria pass in staging. The milestone runs on the local stack.
- A second engineer approves the work. There is one maintainer, who does not review every change.

Until then, the October build is a demonstration on synthetic data. It is not ready for a real applicant.

#### What remains open on 2 November 2026

The October build meets the scope table above, with the gaps listed in [what the first release leaves out](demo/mvp1-known-gaps.md). These are plans, not results: each line says what it closes with, and nothing is marked closed before the 18 December check (S12-91) against merged code.

- **Acceptance criteria pass in staging: still unmet.** Staging is built in November (S11-35, S11-65). The item closes when signed images first reach staging and the demonstration round's end-to-end test passes there (S11-71, planned 19 November). That comes after the rate limits (S11-36), the outbound request guard (S11-32) and both fixes from the second security review have merged.
- **Reviewed and approved by at least one other engineer: still unmet.** It waits for the reviewers: the second security pass over authentication and row-level security (S11-05, S11-09, S11-17, S11-20, with fixes in S11-24, S11-30 and S11-69), the external review of the deferred sign-in features (findings fixed in S12-38), and a contract reviewer for module server code from 30 November. No date is promised.

Password reset and invitations were built in October, so they are not listed. The October build is still a demonstration on synthetic data and is not ready for a real applicant. Live applicant data still waits for Gate 1.

| Epic            | Item that waits                               | Planned to close with                           |
| --------------- | --------------------------------------------- | ----------------------------------------------- |
| E1 Platform     | Staging on Google Cloud                       | S11-35, S11-65, S11-71                          |
| E1 Platform     | Helm chart                                    | S12-11                                          |
| E2 Identity     | Single sign-on (OpenID Connect, SAML)         | S11-60, S11-62, S11-90, S11-99                  |
| E2 Identity     | Passkeys; authenticator app for applicants    | S11-83, S11-100                                 |
| E2 Identity     | Backup codes; remembered devices              | S11-49; S11-46                                  |
| E2 Identity     | Changing email; breached-password check       | S11-73; S11-77                                  |
| E2 Identity     | Account security screens                      | S11-94                                          |
| E3 Governance   | Retention deletion                            | S11-97, S11-102, S11-107                        |
| E3 Governance   | Subject access requests                       | S11-85                                          |
| E3 Governance   | Erasure                                       | S11-106, S11-109, S11-110                       |
| E3 Governance   | Screens for retention, access and erasure     | S12-05                                          |
| E3 Governance   | Classification of each answer                 | S11-78                                          |
| E3 Governance   | Audit search and export                       | S12-49, S12-57                                  |
| E4 Set-up       | Export and import of configuration            | S12-39, S12-56                                  |
| E5 Forms        | File upload                                   | S11-61, S11-74, S11-81, S11-87                  |
| E6 Portal       | Browsing before sign-in                       | S12-55, S12-64                                  |
| E6 Portal       | Messaging                                     | S12-32, S12-41                                  |
| E6 Portal       | Manual accessibility audit                    | January 2027, prepared by S11-07 and S11-16     |
| E7 Triage       | Saved views, owners, labels                   | S12-39, S12-56                                  |
| E7 Triage       | Notes and messages                            | S12-32, S12-40                                  |
| E9 Decisions    | Test send                                     | S12-39, S12-56                                  |
| E9 Decisions    | Reminders                                     | S12-50                                          |
| E10 Data out    | CSV of saved views                            | S12-49, S12-88                                  |
| E10 Data out    | Board packs                                   | S12-78, S12-88                                  |
| E10 Data out    | 360Giving publishes verified identifiers only | S12-30                                          |
| E10 Data out    | Scheduled and incremental feeds, BigQuery     | Later, with the insight tool's next version     |
| E11 Design      | External accessibility audit                  | January 2027, at Gate 1                         |
| E12 Operability | Off-site backups; timed restore rehearsal     | S11-88; S12-01                                  |
| E12 Operability | Runbooks                                      | S11-111, S11-112                                |
| E12 Operability | Dashboards                                    | S11-15, S11-72                                  |
| Suite           | The CRM tool's first version                  | S12-25, S12-33, S12-42, S12-51, S12-58          |
| Suite           | Release emails move to the background worker  | S11-92                                          |
| Suite           | Direct charitable activities, finance         | Later waves; no finance code is built this year |

Three Gate 1 engineering items stay open too: organisation details as submitted (S11-66, S11-93), the person each audit event is about (S11-55) and idempotent create requests (S11-80).

## Scope and success

V1 lets a design-partner funder run one real funding round end to end, from opening a programme to releasing decisions, on a secure, compliant core. It is delivered in 12 two-week sprints (about 24 weeks) and ends at Gate 1, before any live applicant data is accepted.

The product vision, compliance framework and architecture principles are in the companion strategy doc, _Fairfold: The Gift and the Service_. This plan assumes those decisions stand.

**V1 delivers:**

1. A secure multi-tenant core: authentication with MFA and SSO, role-based access, tenant isolation, an immutable audit log and data-governance tooling.
2. Programme set-up: programmes, rounds, stages, rubrics and email templates, configurable without code.
3. A form builder and an accessible applicant portal.
4. Eligibility screening and a staff triage workspace.
5. Assessment: reviewer assignment, conflict-of-interest recusal, blind review and rubric scoring.
6. Private decisions with bulk release.
7. Data out: 360Giving export, CSV export and a change feed to BigQuery or another warehouse.
8. Deployment as one container stack, on the managed Google Cloud service and via Docker Compose.

**Success criteria:**

| Measure                                                        | Target                                       |
| -------------------------------------------------------------- | -------------------------------------------- |
| Design partner runs a real round fully on the platform         | 1 round, all stages                          |
| Applicants who start an application and submit it              | ≥ 80%                                        |
| Staff admin time per application versus partner's current tool | Measurably lower, baseline taken in sprint 1 |
| WCAG 2.2 AA on applicant and reviewer journeys                 | No open level A or AA failures               |
| Penetration test high or critical findings open at go-live     | 0                                            |
| Restore from backup                                            | Tested and documented, under 4 hours         |
| Fresh self-hosted install from docs                            | Under 1 hour for a competent admin           |

## Out of scope for V1

These are deliberately deferred to Phase 2 or later. Requests for them during V1 go to the backlog, not the sprint.

- Grant agreements, e-signature, payment schedules and finance exports.
- Monitoring reports, follow-up forms and closeout.
- Organisation and contact CRM layer beyond the applicant's own profile. The party core is now in V1; see the [October 2026 update](#october-2026-update).
- Companies House and Charity Commission lookups, sanctions screening and fraud controls.
- Plugin API (V1 keeps internal extension points clean so the API can be published in Phase 2).
- AI features of any kind.
- Reviewer calibration and portfolio analytics dashboards (reporting happens in the warehouse).
- Multi-language interface (English only, with text externalised so translation is possible later).
- Native mobile apps (responsive web only).

## Technical baseline

One TypeScript monorepo, one Postgres database, one container stack. Every choice must run on vanilla Postgres in Docker; nothing may depend on a Google-only feature.

### Stack

| Concern         | Choice                                                                     | Notes                                           |
| --------------- | -------------------------------------------------------------------------- | ----------------------------------------------- |
| Language        | TypeScript throughout                                                      | Strict mode                                     |
| Frontend        | React, Vite, Tailwind, accessible component library (Radix-based)          | Two apps: staff console and applicant portal    |
| Backend         | Node.js with Fastify, typed API with OpenAPI schema generated from code    | Server re-validates everything the client sends |
| Shared domain   | `packages/domain`: form engine, eligibility rules, stage logic, validation | Runs identically in browser and server          |
| Database        | PostgreSQL 16+, row-level security for tenancy                             | Enforced foreign keys and constraints           |
| Data access     | Typed SQL query builder with versioned migrations (Drizzle or Kysely)      | Migrations reviewed like code                   |
| Auth            | Open-source auth supporting TOTP and WebAuthn MFA, OIDC and SAML SSO       | Library choice is an open decision              |
| Background jobs | pg-boss (Postgres-backed queue)                                            | No extra infrastructure to host                 |
| Files           | S3-compatible storage, virus scanning with ClamAV on upload                | Cloud Storage in managed service                |
| Email           | Provider-agnostic SMTP adapter                                             | Templates versioned in config                   |
| Observability   | OpenTelemetry traces and metrics, structured JSON logs                     | Sensitive fields redacted at source             |
| Infrastructure  | Terraform for Google Cloud; Docker Compose and Helm chart for self-hosting | Same images everywhere                          |

### Repository layout

```
apps/
  api/            Fastify server, endpoints, jobs
  console/        staff and reviewer app
  portal/         applicant app
packages/
  domain/         forms, eligibility, stages, scoring, shared types
  db/             schema, migrations, RLS policies, seed data
  ui/             accessible component library
  config/         programme config schema and validators
infra/
  terraform/      managed service on Google Cloud
  compose/        self-hosted Docker Compose
  helm/           Kubernetes chart
docs/             admin guide, hardening guide, evidence pack
```

### Environments

| Environment | Purpose                                                | Data                        |
| ----------- | ------------------------------------------------------ | --------------------------- |
| Local       | Development, Docker Compose                            | Synthetic seed only         |
| CI          | Automated tests per pull request                       | Ephemeral, synthetic        |
| Staging     | Integration, UAT with design partners, pen test target | Synthetic only              |
| Production  | Managed service, `europe-west2`                        | Live data only after Gate 1 |

### Pipeline on every pull request

Type check, lint, unit and integration tests, Playwright end-to-end tests, axe accessibility checks, static analysis (Semgrep or CodeQL), dependency and container vulnerability scan (Trivy), secrets scan (gitleaks), licence check and SBOM generation (Syft). Merges need a green pipeline. An approving review from a second person is the aim, and does not happen yet. Releases are tagged, built once, signed and promoted through environments unchanged.

## Core data model

The application submission is the centre of the model. Every table carries `tenant_id`, protected by row-level security, plus created and updated timestamps and actor.

```
Tenant ──< Membership >── User (staff, reviewers)
   │
   ├──< Programme ──< Round ──< Stage ──> Rubric ──< Criterion
   │        │           └──< ReviewerPool >── User
   │        └──< Form ──< FormVersion (JSON field definitions)
   │
   ├──< ApplicantAccount >── ApplicantOrganisation
   │
   └──< Application (Round, FormVersion, ApplicantAccount)
            ├── answers (JSON keyed by stable field id)
            ├──< EligibilityResult
            ├──< ReviewAssignment ──< Review ──< Score (per Criterion)
            ├──< ConflictDeclaration
            ├──< Decision (outcome, amount, released_at)
            ├──< Message · Note · Attachment
            └──< StageTransition

Cross-cutting: AuditEvent · FieldClassification · RetentionPolicy
               ConsentRecord · EmailTemplate · ConfigVersion
```

### Rules the team must hold to

- **Answers are keyed by stable field ids**, never labels, so renaming a question never orphans data. Applications pin the `FormVersion` they were submitted against.
- **Real foreign keys and constraints.** No text-typed foreign keys.
- **Every field has a classification** (public, internal, personal, special category) and a retention rule. Export, erasure, subject access and the warehouse feed all read these.
- **Audit events are append-only.** No update or delete permission exists on the table for the application role. Each event records actor, action, entity, before and after values, and request id.
- **Decisions are private until released.** Recording an outcome and notifying the applicant are separate operations; the portal only ever sees released outcomes.
- **Programme configuration is versioned.** Every change to stages, rubrics, forms or templates creates a `ConfigVersion` with author and diff.

## Epics and acceptance criteria

Twelve epics. Each is done only when its acceptance criteria pass in staging and the definition of done is met.

### E1 Platform foundation

- Monorepo, pipeline and all four environments running; a merged change reaches staging automatically.
- Docker Compose brings up the full stack locally with synthetic seed data in one command.
- Terraform provisions the managed environment from scratch with no manual steps.

### E2 Identity and access

- Staff sign in with email and password plus mandatory MFA (TOTP or WebAuthn); SSO via OIDC and SAML configurable per tenant.
- Applicants sign in with email verification; MFA optional but offered.
- Roles: Tenant Admin, Programme Manager, Reviewer, Applicant. Permissions checked server-side on every endpoint; the acting user always comes from the session.
- Automated tests prove one tenant cannot read or write another tenant's rows, including through direct SQL with the application role.
- Sessions expire after inactivity; admins can revoke sessions and deactivate users.

### E3 Audit and data governance

- Every create, update, delete, sensitive read, decision and permission change writes an audit event; admins can search and export the log.
- Field classification and retention rules configurable per tenant, with sensible defaults.
- A scheduled job deletes or anonymises data past its retention date and logs what it did.
- Subject access request: admin generates a complete machine-readable export for one person within minutes.
- Erasure request: removes or anonymises a person's personal data while preserving the audit trail's integrity.

### E4 Programme configuration

- Managers create programmes and rounds with open and close dates in a stated timezone, budget and late-submission policy.
- Stages are configurable (default Intake, Review, Decision), reorderable, each with its own rubric.
- Rubrics define criteria, weights and score scales.
- Programme configuration can be exported and imported as a versioned file; every change is logged as a `ConfigVersion`.

### E5 Form builder and engine

- Field types: short and long text with word limits, number, currency, date, email, phone, URL, single and multiple choice, dropdown, yes/no, file upload, address, and content blocks.
- Sections as steps, conditional show and hide logic, required rules and validation, per-field hide-from-reviewers flag.
- Live applicant preview; publishing a form creates an immutable version.
- The same form engine validates in browser and on server; server rejects anything the client should have blocked.

### E6 Applicant portal

- Applicants browse open programmes, see eligibility, dates and award ranges before starting.
- Multi-step application with autosave, file upload, a review page listing missing items, submit and withdraw.
- Status tracking shows only released outcomes; secure messaging with the funder.
- Applicant journey passes WCAG 2.2 AA manual audit, works on mobile and with a screen reader.

### E7 Eligibility and triage

- Eligibility questions can stop an applicant early with a clear explanation, and staff can see eligibility results.
- Staff submissions list with filters (programme, round, stage, status, owner, score, late), saved views and bulk actions (move stage, assign owner, add label).
- Submission detail shows answers, attachments, history, notes with mentions and messages.

### E8 Assessment

- Reviewer pools per programme; assign reviewers manually or automatically by a set number per application, balanced by open workload.
- Reviewers declare conflicts before scoring; a declared conflict removes the assignment and is audited.
- Blind review hides applicant identity fields throughout the reviewer view.
- Scoring workspace shows the application beside the rubric, autosaves, and supports keyboard navigation.
- Managers see score spread between reviewers per application.

### E9 Decisions and notifications

- Managers record accept (with amount), waitlist or decline, singly or in bulk.
- Decisions remain private until released; release sends the matching email template and updates the portal.
- Email templates with merge fields, per-programme overrides, preview and test send.
- Scheduled reminders for unsubmitted drafts near deadline and for overdue reviews.

### E10 Data out

- 360Giving export for awarded grants, validated against the current standard, with tenant control over which fields publish.
- CSV export of any saved view, respecting permissions and field classification.
- Change feed to BigQuery (managed service) and a documented logical-replication route for self-hosters.
- Board pack PDF of selected applications.

### E11 Accessibility and design system

- Shared component library meets WCAG 2.2 AA, with axe checks in CI and documented keyboard patterns.
- Content style guide for plain-English interface text and error messages.

### E12 Operability

- Backups with point-in-time recovery; a timed restore rehearsal documented.
- Dashboards and alerts for errors, latency, job failures and security events.
- Runbooks for incident response, restore, user lockout and tenant onboarding.
- Admin guide and self-hosting hardening guide published in `docs/`.

## Delivery schedule

This is the original schedule. The [October 2026 update](#october-2026-update) moves milestone M3 earlier and changes what it includes.

Twelve two-week sprints with four milestones. Security and governance come first so every later feature is built on them, not retrofitted.

| Sprint | Weeks | Focus                                                                                               | Epics    |
| ------ | ----- | --------------------------------------------------------------------------------------------------- | -------- |
| 1      | 1–2   | Repo, pipeline, environments, Terraform, design system start; baseline partner's current admin time | E1, E11  |
| 2      | 3–4   | Auth, MFA, roles, tenant isolation with RLS tests                                                   | E2       |
| 3      | 5–6   | Audit log, field classification, SSO                                                                | E2, E3   |
| 4      | 7–8   | Programmes, rounds, stages, rubrics, config versioning                                              | E4       |
| 5      | 9–10  | Form engine and builder                                                                             | E5       |
| 6      | 11–12 | Applicant portal: browse, apply, autosave, submit                                                   | E6       |
| 7      | 13–14 | Eligibility, staff submissions list, submission detail, messaging                                   | E6, E7   |
| 8      | 15–16 | Reviewer pools, assignment, conflicts, blind review                                                 | E8       |
| 9      | 17–18 | Scoring workspace, decisions, release, email templates, reminders                                   | E8, E9   |
| 10     | 19–20 | 360Giving export, CSV, change feed, board packs; retention, SAR and erasure tooling                 | E3, E10  |
| 11     | 21–22 | Hardening, accessibility audit fixes, runbooks, restore rehearsal; external pen test starts         | E11, E12 |
| 12     | 23–24 | Pen test fixes, Cyber Essentials Plus assessment, design-partner UAT, Gate 1 review                 | All      |

**Milestones**

| Milestone              | End of sprint | Demonstrated by                                                                                |
| ---------------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| M1 Secure skeleton     | 3             | Two tenants, MFA sign-in, isolation tests green, audit events visible                          |
| M2 Applicant can apply | 7             | Synthetic applicant submits to a configured programme; staff triage it                         |
| M3 End-to-end round    | 10            | Full round on synthetic data: apply, assess, decide, release, export to 360Giving and BigQuery |
| M4 Gate 1              | 12            | All Gate 1 deliverables signed off; first live round approved to open                          |

Contingency: sprints 11 and 12 absorb slippage. If M3 slips by more than one sprint, cut scope from E10 (board packs first, then the change feed) rather than hardening time.

## Definition of done

A story is done only when all of the following are true. No exceptions for deadline pressure; unmet items become explicit, logged debt approved by the tech lead.

The October 2026 milestone leaves two items open; see [Known debt](#known-debt).

- [ ] Acceptance criteria pass in staging.
- [ ] Unit and integration tests cover the new logic; end-to-end test added for any user journey change.
- [ ] Permissions enforced server-side and covered by a test, including a cross-tenant denial test for any new data.
- [ ] Audit events written for any state change or sensitive read.
- [ ] New fields classified, with a retention rule, and included in export, SAR and erasure handling.
- [ ] Keyboard and screen-reader checked; no axe violations.
- [ ] Interface text follows the content style guide.
- [ ] Pipeline green: no new high or critical vulnerabilities, secrets or licence conflicts.
- [ ] Migrations reversible or with a documented rollback.
- [ ] Admin or self-hosting docs updated where behaviour changed.
- [ ] Reviewed and approved by at least one other engineer.

**Quality targets for V1:** p95 page response under 500 ms at design-partner load; zero known high or critical vulnerabilities at release; applicant pages usable on a 3G mobile connection.

## Gate 1 compliance deliverables

No live applicant data enters production until every item below is complete and signed off. The engineering team produces most of the evidence; the service company owns the certifications and contracts.

| Deliverable                                         | Owner                            | Evidence                                                       | Due             |
| --------------------------------------------------- | -------------------------------- | -------------------------------------------------------------- | --------------- |
| ICO registration                                    | Service company                  | Registration certificate                                       | Before sprint 1 |
| Records of processing                               | Service company, with tech lead  | Register covering all data categories in the model             | Sprint 4        |
| DPIA for the managed service                        | Service company, with tech lead  | Signed DPIA with risks and mitigations                         | Sprint 8        |
| Data processing agreement with each design partner  | Service company                  | Signed DPAs                                                    | Sprint 10       |
| Privacy notice templates for funders and applicants | Service company                  | Published templates                                            | Sprint 10       |
| Accessibility audit, WCAG 2.2 AA                    | External auditor                 | Report with all A and AA issues fixed; accessibility statement | Sprint 11       |
| Penetration test against OWASP ASVS Level 2         | External CREST-accredited tester | Report; high and critical issues fixed and retested            | Sprint 12       |
| Cyber Essentials Plus                               | Service company                  | Certificate                                                    | Sprint 12       |
| Backup restore rehearsal                            | Engineering                      | Timed record of full restore to a clean environment            | Sprint 11       |
| Incident response plan and breach procedure         | Service company, with tech lead  | Plan with 72-hour ICO reporting route; tabletop record         | Sprint 11       |
| Security policy and disclosure route                | Engineering                      | `SECURITY.md` and published contact                            | Sprint 1        |
| SBOM and licence inventory for the release          | Engineering                      | Generated by pipeline for the Gate 1 release                   | Sprint 12       |
| Self-hoster evidence pack, first edition            | Engineering                      | Control mapping, hardening guide, DPIA template                | Sprint 12       |

The compliance list rests on general knowledge; confirm the regime list with a solicitor and security assessor before sprint 4.

## Team and ways of working

V1 needs about four full-time-equivalent people plus design-partner time. A smaller team stretches the schedule; it should not cut the hardening sprints.

| Role                           | Commitment                | Responsibilities                                                          |
| ------------------------------ | ------------------------- | ------------------------------------------------------------------------- |
| Product owner                  | 0.5 FTE                   | Backlog, priorities, design-partner relationships, sign-off on acceptance |
| Tech lead                      | 1 FTE                     | Architecture, security design, code review standards, Gate 1 evidence     |
| Full-stack engineers           | 2 FTE                     | Feature delivery across API, console and portal                           |
| UX and accessibility designer  | 0.5 FTE                   | Journeys, design system, content style, usability testing                 |
| DevOps and security engineer   | 0.5 FTE                   | Infrastructure, pipeline, monitoring, backups, security tooling           |
| Design-partner representatives | 2–4 hours per sprint each | Sprint reviews, UAT, real-world configuration                             |

**Rhythm**

- Sprint planning and review every two weeks; design partners join reviews from sprint 4.
- Short daily stand-up; weekly security and architecture review with the tech lead.
- All work in the public repository from day one, with issues, decisions and roadmap open.
- Architecture decision records in `docs/adr/` for every significant choice.
- Usability testing with real applicants, including at least one disabled user, in sprints 7 and 10.

**Handover expectations for a delivery partner**

- Code, infrastructure and documentation live in the project's repository and cloud accounts, never the supplier's.
- All work is released under the project licence, with DCO sign-off on every commit.
- The supplier supports Gate 1 evidence gathering and the external pen test and accessibility audit.
- Weekly written progress against milestones, with risks flagged as they arise.

## Decisions needed before kickoff

These block sprint 1 or shape early architecture. Each needs an owner and an answer recorded as an architecture decision record.

- [x] Employment and IP position confirmed in writing.
- [ ] Legal entities in place: stewardship body and service company, or a single entity to start.
- [ ] Licence confirmed: AGPL-3.0 for the platform, permissive for the plugin API.
- [ ] Build standalone, or use Twenty for the relationship layer (affects Phase 2 more than V1, but shapes the data model now).
- [ ] Auth library chosen: an embedded library versus an external identity provider such as Keycloak.
- [ ] ORM or query builder chosen: Drizzle or Kysely.
- [ ] Delivery model: in-house hires, a delivery partner, or a mix.
- [ ] Three design partners signed, with a named contact and a target round date for each.
- [ ] Budget confirmed for external pen test, accessibility audit, Cyber Essentials Plus and hosting through Gate 1.
- [ ] Working product name and domain.

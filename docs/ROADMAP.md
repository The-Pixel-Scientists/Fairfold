# Roadmap

Where Fairfold is today and where it is going next. These are plans, and
dates can move. When one does, this page changes first.

Last updated 7 December 2026.

## In one minute

- **Done:** Fairfold Grants runs a whole funding round on synthetic data
  ([v0.1.0](https://github.com/The-Pixel-Scientists/Fairfold/releases/tag/v0.1.0),
  October 2026).
- **Now:** the shared platform, and the first versions of five more tools on
  synthetic data: CRM, Due Diligence, Forms, Data Protection and Reporting.
  [v0.3.0](https://github.com/The-Pixel-Scientists/Fairfold/releases/tag/v0.3.0)
  (December 2026) added what a funder moving from another system needs, and
  first versions of wave 2's tools have followed it into the repository.
- **Early 2027:** independent security and accessibility testing, then the
  first live funding round in March.
- **Through 2027:** three more waves of tools, until every tool in the suite
  has launched by the end of the year.

Nothing here is ready for real personal data yet. Real data waits for the
independent testing below.

## Timeline

| When                      | What                                                                                                                        | Status    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------- |
| October 2026              | A full funding round in Fairfold Grants, from programme set-up to releasing decisions and exporting data, on synthetic data | Done      |
| November to December 2026 | The shared platform, and wave 1's first versions on synthetic data                                                          | Under way |
| December 2026             | v0.3.0: five things a funder moving from another grants system needs, brought forward from later waves                      | Done      |
| January 2027              | Wave 1 finished, then a penetration test, Cyber Essentials Plus and an accessibility audit                                  | Planned   |
| March 2027                | The first live round: Grants with CRM, Due Diligence, Forms, Data Protection and Reporting                                  | Planned   |
| June 2027                 | Wave 2: Payments, Impact, Governance, Communications, more programme types and Integrations                                 | Under way |
| September 2027            | Wave 3: Activities, Fund Accounting, Recruitment, Volunteers, the Field App and the Bid Manager                             | Planned   |
| December 2027             | Wave 4: Fundraising, Case Management, Membership, the Assistant, the Funding Map and the Organisation Profile               | Planned   |

## Now: the platform and wave 1

Fairfold Grants reached its first milestone at the end of October 2026: a
complete funding round on synthetic data, run on one machine with
`pnpm stack`. The [demo guide](demo/mvp1-demo.md) walks through it.

You can try it without installing anything at
[demo.fairfold.org.uk](https://demo.fairfold.org.uk/): a live demo at an
invented funder, where you sign in with one click as one of six people.
Everything in it is made up, and it is wiped every night.

Since then the work has gone into the platform every tool shares, and into
the first wave of tools. Each of these has a first version in this
repository, working on synthetic data and switched off until a tenant
administrator switches it on
([ADR 0024](adr/0024-no-tool-on-by-default.md)):

| Tool                                           | What its first version does                                                                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Fairfold CRM](../modules/crm)                 | Finds, tidies and organises the organisations and people a funder works with, on the shared record every tool uses. Staff can change a record's details, check its identifiers, import records from a CSV file and undo a merge |
| [Fairfold Due Diligence](../modules/assure)    | Registry lookups, look-alike records, checklists and monitoring visits. Sanctions screening downloads and loads its list each day once an operator sets its address. It advises; a named person decides                         |
| [Fairfold Forms](../modules/forms)             | Feedback forms, surveys and check-ins on the same form engine as grant applications. Forms and responses reach the warehouse snapshot                                                                                           |
| [Fairfold Data Protection](../modules/privacy) | Subject access requests, breaches, impact assessments and records of processing                                                                                                                                                 |
| [Fairfold Reporting](../modules/insight)       | Reports, fair-funding figures with small numbers hidden, and files for regulators that a person checks before sending                                                                                                           |

Grants keeps growing alongside them. Its submissions list now has saved
views the whole team shares, and a view exports as a CSV file made by a
background job, for the member who asked and nobody else. A programme's
set-up (its rounds, stages, rubrics, forms and emails) downloads as a file
and imports as a new draft programme, at the same funder or another.

None of them is finished. [What the first release leaves out](demo/mvp1-known-gaps.md)
lists every gap we know about, in plain words.

## December 2026: v0.3.0, for funders moving from another system

We checked Fairfold against the grants and CRM system a working funder runs
today, looking for anything they rely on that Fairfold has no plan for. Five
things would stop a funder moving across, so they come forward into v0.3.0
instead of waiting for their wave:

- **Grants beyond the UK.** Organisations and addresses outside the UK, and
  identifiers from any [org-id.guide](https://org-id.guide/) list. Recording
  the countries where the work happens and the countries that benefit, and
  amounts in other currencies, come later.
- **Project budgets.** A budget on each application and award, by category
  and by year or quarter, with planned, contracted and actual amounts and
  any underspend.
- **Commitments for the accounts.** Each payment due marked as a liability
  or a contingent commitment, with a commitment schedule the finance team
  can read month by month.
- **Monitoring that keeps track.** Progress reports with due dates, a fixed
  ladder for late ones (due soon, overdue, then escalated at 28 days),
  reminders sent by message and email in one click, and sending a report back
  to the grantee for changes. Reminders are not yet sent on a schedule by
  themselves: a person sends them.
- **More than one kind of review.** Each stage of a round holds one kind of
  review: assessment, due diligence, peer review, committee readiness or
  closeout, with its own criteria and due date, and every kind is scored. The
  kinds run one stage after another, not side by side.

[v0.3.0](https://github.com/The-Pixel-Scientists/Fairfold/releases/tag/v0.3.0)
was published on 6 December with all five: organisations and addresses
anywhere, with any org-id.guide identifier; project budgets by category and
by year or quarter; liable and contingent payments with a monthly commitment
schedule; progress reports with an overdue ladder whose days each round
sets, sending a report back, and reminders staff send from the ladder; and a
kind of review on each stage.

Three loose ends were tied the day after. A round can ask applicants for
their budget, so they enter it themselves in the portal instead of staff
keying it in. The rubric page takes any kind of review a funder names, and
the five defaults take the funder's own wording. Budgets and payment
schedules reach the warehouse snapshot.

Still to come: the countries a grant's work happens in and benefits, amounts
in currencies other than pounds, reminders sent on a schedule without a
person pressing a button, and different kinds of review side by side on the
same stage. The [known gaps](demo/mvp1-known-gaps.md) say more.

Like everything else here, these run on synthetic data until the
independent testing below is done.

## One tool for any funder

Fairfold is not built around one organisation. Stages, scoring criteria,
forms, labels, email templates, reminders, checklists and retention periods
were already each funder's own to set. Now the words are too: an
administrator can rename every role, decision and applicant status, choose
how applicants are asked about their organisation, and set the stages every
new round starts with. Everyday defaults ship for all of them. Times on
screen and in reminder emails follow the funder's own time zone and say
which one it is, not UK time.

Some things are still fixed, and are planned rather than done: roles a
funder defines for itself, amounts in currencies other than pounds, number
and date formats other than British ones, and data protection rules and
registers outside the UK.

## January to March 2027: testing, then the first live round

The rest of wave 1 is finished in January. Then an independent penetration
test, a Cyber Essentials Plus assessment and an accessibility audit look at
what has merged, along with a data protection impact assessment and data
processing agreements. Their fixes come first.

Only after that does Fairfold hold real data. The first live funding round is
planned for March 2027, with Grants and the five wave 1 tools.

## June 2027: wave 2, running the money

Wave 2 is built in the first quarter of 2027 and launches in June. It is
scoped, and the decisions it rests on are written up as proposals:

- **Payments,** with what happens after an award: agreements sent for
  signature, instalments released when their conditions are met, monitoring
  reports, variations and closeout. Payments go out through regulated
  providers and into the funder's accounting system. Fairfold never holds the
  money ([ADR 0041](adr/0041-money-and-the-finance-boundary.md)), and changes
  to bank details need two people
  ([ADR 0043](adr/0043-payee-bank-details-and-payment-controls.md)). Its first
  version is already in the repository
  ([ADR 0052](adr/0052-post-award-and-payment-requests.md)): payee bank
  details entered by one person and approved by another, payment runs with
  approval, a payment file for the funder's bank, and instalments of an award
  sent to be paid. Each organisation chooses how many approvers it needs and
  which of its roles hold each duty.
- **More programme types:** prizes, staged challenges and fellowships, with
  outside panels and participatory voting.
- **Impact:** one outcomes framework that grants and, later, activities and
  casework report against. Its first version is built: a funder writes its
  outcomes and indicators in its own words, sets targets for the whole funder
  or one programme, records its own results and the figures grantees report,
  and sees progress on one page. The figures reach the warehouse and
  Reporting. Still to come: grantees entering their own figures in the
  portal, and evidence uploads.
- **Governance:** boards, committees, board packs from live data, a conflicts
  of interest register and a delegated authority matrix. A first slice is in
  the repository: boards and groups with their members, meetings with
  minutes, decisions with each member's vote, the register of interests, and
  delegation rules an organisation writes for itself
  ([ADR 0053](adr/0053-delegated-authority-rules.md)).
- **Communications:** newsletters sent only to people who agreed to hear from
  you ([ADR 0033](adr/0033-consent-and-communications.md)), and stories
  published with consent that can be withdrawn. Its first screens are already
  in the repository: writing a mailing, checking who it would reach, sending
  it with the consent check, and seeing why anyone was left out.
- **Integrations:** a REST API, signed webhooks, and controlled access for a
  funder's own AI agents through an MCP server
  ([ADR 0048](adr/0048-agent-access-through-mcp.md)). Agents can find,
  summarise and draft. They cannot award, reject, release or pay anything:
  a named person does that, in Fairfold. The first parts are already in the
  repository: API clients that an administrator sets up, read access with
  short-lived tokens, and signed webhooks with their delivery log
  ([ADR 0055](adr/0055-integrations-as-built.md)); and an MCP server with
  its first two read-only tools, which a member connects an agent to for
  themselves once an administrator has switched it on
  ([ADR 0056](adr/0056-agent-access-as-built.md)). Tools that draft, and
  limits for each connection, are still to come.

## September and December 2027: beyond grants

Waves 3 and 4 take Fairfold beyond grant-making, to charities that run
services, raise money and manage members. Each tool's folder in
[`modules/`](../modules) says what it will do. By the end of 2027 every tool
in the suite is planned to have launched.

## What does not change

Whatever moves on this page, these hold:

- People decide. Fairfold never rejects an application, awards a grant or
  makes a payment on its own.
- No real data before independent testing.
- Every feature is released to everyone, under the same licence. Nothing is
  held back for paying customers.
- We say what works and what does not yet.

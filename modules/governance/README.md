# Fairfold Governance

**Planned for launch in June 2027.** A first slice is built: boards and
groups, their meetings and decisions, and who may approve what.

Trustee boards, board packs, decisions, conflicts of interest, risks, policies
and incidents in one place.

Like every Fairfold tool, Fairfold Governance will work on its own or
alongside the others. It runs on the shared platform: accounts and
permissions, an audit log, the shared record of organisations and people, and
the data warehouse. See the [project README](../../README.md) for the whole
suite and what is built today.

Code name: `governance`.

## What is built

- **Boards and groups.** A board, committee, panel or any other group that
  meets and decides, with the group it reports to and its quorum. The kind of
  group is the organisation's own word: Fairfold suggests a few and accepts
  any.
- **Meetings.** A date, a place, an agenda and minutes. Once the minutes are
  approved, the meeting, its agenda and its decisions take no more changes.
- **Decisions.** What was decided, the outcome in the organisation's own
  words, the date and, where a vote was taken, the count. A decision can be
  recorded outside a meeting.
- **Delegated authority.** Rules that say who may approve what, up to what
  amount, and how many approvers it takes. A rule is held by a role, a team
  or a board, never by a named person, so it survives people moving on
  ([ADR 0053](../../docs/adr/0053-delegated-authority-rules.md)). With no
  rule, an approval takes two people. Other tools ask through
  `delegationFor` in `@pixel-scientists/governance/server`; none does yet.

## What is not built yet

- The register of interests and named votes. Both name a person, so they wait
  for the link to the shared record, with subject access, erasure and merging
  handled.
- Board members and their terms.
- Board packs. Their PDF output needs a dependency that is not yet approved.
- A view for trustees in the portal.
- Risks, policies and incidents.
- Rows in the data warehouse.

## Switching it on

No tenant has Governance unless a tenant admin switches it on under
Settings, Tools
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## Who can do what

| Permission                      | What it allows                                        | Roles that have it by default            |
| ------------------------------- | ----------------------------------------------------- | ---------------------------------------- |
| `governance.records.read`       | Read boards, meetings, decisions and delegation rules | Tenant admin, programme manager, analyst |
| `governance.meetings.manage`    | Plan meetings, write minutes, record decisions        | Tenant admin, programme manager          |
| `governance.boards.manage`      | Add, change and archive boards and groups             | Tenant admin                             |
| `governance.delegations.manage` | Set, change and remove delegation rules               | Tenant admin                             |

## What belongs to this module

| What                             | Where                                                   |
| -------------------------------- | ------------------------------------------------------- |
| Database schema                  | `governance`                                            |
| Migrations                       | `packages/db/migrations/NNNN_governance_<description>/` |
| Field classification             | `packages/db/classification/governance.ts`              |
| Generated database types         | `packages/db/src/generated/governance.ts`               |
| Published contracts              | `modules/governance/src/contracts/`                     |
| Routes and services              | `modules/governance/src/server/`                        |
| Staff screens                    | `modules/governance/src/console/`                       |
| Applicant and respondent screens | `modules/governance/src/portal/`                        |
| Guides                           | `modules/governance/docs/`                              |

Its entry points, `@pixel-scientists/governance/contracts`, `/server`,
`/console` and `/portal`, follow the same import rules as every module's (see
the [party module](../party/README.md#entry-points)), and `pnpm check`
enforces them.

## A note on what goes in the text

Minutes, agenda notes and the wording of decisions are free text, and people
will be named in them. They are classified as personal data and kept for the
life of the tenant, but no column links them to a person's record, so a
subject access request does not find them by itself. Search the minutes by
hand when answering one, until the register of interests brings the link.

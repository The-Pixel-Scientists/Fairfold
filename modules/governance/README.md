# Governance

**Part of v1.0:** boards and groups and who sits on them, their meetings and
decisions with each member's vote, the register of interests, who may approve
what, the registers of risks, policies and incidents, and the trustees' own
pages.

Trustee boards, board packs, decisions, conflicts of interest, risks, policies
and incidents in one place.

Like every Fairfold tool, Governance works on its own or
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
- **Members.** Who sits on a group, in what role and for what term. The
  person comes from the shared record, so Governance holds no names of its
  own. The role is the organisation's own word. A seat that has ended is
  kept, so past votes still make sense.
- **Meetings.** A date, a place, an agenda and minutes. Once the minutes are
  approved, the meeting, its agenda and its decisions take no more changes.
- **Decisions.** What was decided, the outcome in the organisation's own
  words, the date and, where a vote was taken, either the count alone or how
  each member voted: for, against, abstained or took no part. With names
  recorded, the count is worked out from them. A decision can be recorded
  outside a meeting.
- **Decisions between meetings.** Staff put a question to a group with a day to
  answer by, and each trustee answers in the portal. They see how many have
  answered and never who voted which way. Members can ask questions the whole
  group reads, staff remind whoever has not answered once a day at most, and
  recording the outcome makes a decision with the answers as its named votes
  ([ADR 0091](../../docs/adr/0091-deciding-between-meetings.md)).
- **Questions about a meeting's papers.** Trustees ask in the portal, staff
  answer on the meeting's page, and the whole group reads both until the minutes
  are approved. They are in neither the pack nor the minutes.
- **Register of interests.** What a person has declared, the kind of
  interest in the organisation's own words, when it was declared and when it
  ended, and the organisation it is in where there is one. It has its own
  two permissions, and every reading of it is audited.
- **Conflicts of interest on votes.** A decision may name the
  organisations it is about, such as an applicant. Named votes are then
  checked against interests declared in those organisations that held on
  the decision's date. Each group sets its own rule: warn, so the vote is
  recorded once the person recording it confirms it, or stop, so the
  member can only be recorded as taking no part. The vote keeps the
  interest it was checked against, and that interest can then be ended but
  not removed.
- **Board packs.** Each meeting's page downloads its board pack as an
  accessible PDF made from the records as they stand: the meeting, who sits
  on the group that day, the group's last meeting with its minutes (draft
  ones to approve, or approved), what the groups that report to it decided
  since then, delegated authority ending within 90 days of the meeting, the
  agenda and its notes, each decision with the
  organisations it is about and how the vote fell, the approved minutes,
  and, for a member who may read applications, where the financial year's
  grant-making stands by programme (awarded, paid, and still to pay before
  and after the year end, with the part that waits on a condition) and the
  funding figures behind those organisations, counting what Payments paid.
  The pack is made on request and never stored.
- **Delegated authority.** Rules that say who may approve what, up to what
  amount, and how many approvers it takes. A rule is held by a role, a team
  or a board, never by a named person, so it survives people moving on
  ([ADR 0053](../../docs/adr/0053-delegated-authority-rules.md)). The
  platform's approvals ask the rules whenever a payment run, a change of
  bank details or a variation goes for approval: the narrowest rule that
  covers the amount sets how many must approve, only people holding a
  covering rule may decide, and with rules for the action and none in force
  that covers the amount the request is refused. With no rule for an action,
  the approval step's own count applies. Recording and releasing an award
  ask the award rules too.
- **Risks.** Likelihood and impact in the organisation's own words, a score,
  an aim, an owner, actions as tasks and a review date. Every review is kept,
  so the page shows the picture month by month
  ([ADR 0069](../../docs/adr/0069-trustee-access-and-governance-registers.md)).
- **Policies.** Versions that cannot change once their approval is recorded,
  with the decision that approved them, when each is next reviewed, and who
  has read the one in force.
- **Incidents.** What happened, how serious it was, what was done and learned,
  and which outside bodies were told. They have permissions of their own.
- **Trustees' pages in the portal.** By invitation, tied to a person who holds
  a seat: their groups' meetings, packs, approved minutes and decisions, the
  policies they are asked to read, and their own declared interests.
- **A check on reviewers.** Assigning a reviewer who has declared an interest
  in an applicant warns or stops, as the organisation chooses. Automatic
  assignment always leaves them out.
- **Reporting.** Boards, seats, meetings and who attended, decisions with
  their named votes and the organisations they were about, and the
  delegation rules reach the data warehouse, with risks and how each was
  judged, policies, and each incident's kind, severity and dates. Reporting
  can count them by board and by financial year
  ([data contracts](../insight/docs/data-contracts.md#governance-version-1)).
  Minutes, places, agenda notes, a decision's wording, what an incident was
  and the register of interests never do.

## What is not built yet

- A register of safeguarding concerns. It waits for records that only named
  people may open.
- Voting in the portal on something raised at a meeting.
- An email when somebody comments on a meeting's papers.

## Switching it on

No tenant has Governance unless a tenant admin switches it on under
Settings, Tools
([ADR 0024](../../docs/adr/0024-no-tool-on-by-default.md)). Switching it off
keeps its data, which returns when it is switched back on.

## Who can do what

| Permission                      | What it allows                                         | Roles that have it by default            |
| ------------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| `governance.records.read`       | Read boards, meetings, decisions and delegation rules  | Tenant admin, programme manager, analyst |
| `governance.meetings.manage`    | Run meetings, ask for and record decisions             | Tenant admin, programme manager          |
| `governance.boards.manage`      | Add, change and archive boards, and who sits on them   | Tenant admin                             |
| `governance.delegations.manage` | Set, change and remove delegation rules                | Tenant admin                             |
| `governance.interests.read`     | Read the register of interests                         | Tenant admin, programme manager          |
| `governance.interests.manage`   | Record, change and remove declared interests           | Tenant admin                             |
| `governance.interests.declare`  | Declare, end and confirm interests of your own         | Every role on the team                   |
| `governance.risks.manage`       | Add, change, review and close risks                    | Tenant admin, programme manager          |
| `governance.policies.read`      | Read the policies in force and say you have            | Every role on the team                   |
| `governance.policies.manage`    | Write policies, record approval, see who has read them | Tenant admin, programme manager          |
| `governance.incidents.read`     | Read incidents                                         | Tenant admin, due diligence officer      |
| `governance.incidents.manage`   | Record, change and close incidents                     | Tenant admin, due diligence officer      |
| `governance.settings.manage`    | Set the registers' words, categories and rules         | Tenant admin                             |
| `governance.trustees.manage`    | Invite trustees and end their access                   | Tenant admin                             |

In the portal, `governance.boards.join` lets any account take up an
invitation, and `governance.boards.attend` opens the trustees' pages. Only
taking up an invitation gives the second one.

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

## People and their rights

Seats, votes and declared interests each point at a person in the shared
record, and nowhere else. That link is what the privacy tools work from:

- **Subject access.** A person's export includes their seats, their votes
  and the interests they declared, with what they answered and wrote when their
  group was asked to decide something between meetings.
- **Trustees.** A person's export includes when they confirmed their
  interests and when they had access to the trustees' pages. Erasing them ends
  that access and removes the address the invitation went to. A merge moves
  both to the surviving record, unless it has access of its own.
- **Erasure.** When a person is erased, the kind and wording of each interest
  they declared, and each comment they made on a question put to their group, is
  replaced with "erased". Their seats, votes and answers stay, since
  they hold no free text and a decision's count must still add up; the
  person's name is gone from the shared record, so the screens show "Name
  not on record". The database refuses a new seat, vote or interest for an
  erased person.
- **Merging.** When two records for one person are merged, their seats,
  votes and interests move to the surviving record. Where both records sat
  on the same group at once, or voted on the same decision, the second row
  stays with the old record: both were recorded, and choosing between them
  is not the merge's to do.

## A note on what goes in the text

Minutes, agenda notes and the wording of decisions are free text, and people
will be named in them. They are classified as personal data and kept for the
life of the tenant, but no column links them to a person's record, so a
subject access request does not find them by itself. Search the minutes by
hand when answering one. Record who voted and who declared what in the
members' votes and the register, which a request does find.

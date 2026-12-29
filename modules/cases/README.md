# Case Management

**First version, new in v1.0.**

Case Management is for organisations that support people directly: advice,
housing, mentoring, family support. A case runs from a referral to its close,
and only the people on it can open it.

It works on its own or alongside the other tools. With Forms on, a public form
can bring in referrals. With Impact on, cases close against its outcomes. With
CRM on, a client can be linked to the same person there.

Code name: `cases`. The design is
[ADR 0081](../../docs/adr/0081-case-management.md), and the guide for
administrators is [Case Management](../../docs/admin/case-management.md).

## What is built

- **Referrals in.** Added by staff, or waiting from a public form for someone to
  check and take in. A manager starts work, puts the person on the waiting list
  or turns the referral down.
- **Who can open a case.** The people and teams on it. Row-level security in the
  database holds that rule as well as the API. Every reading is audited, and so
  is every case on a list.
- **The work.** Notes that are corrected and never edited, goals with actions,
  appointments, documents, and assessments the organisation designs itself.
- **Risk.** Concerns at three levels, with the serious ones at the top of the
  case and on every list, and advice on how it is safe to make contact.
- **Reminders.** An email before an appointment, only where the service sends
  them and the person agreed. It gives the day and time, and nothing that says
  who they are seeing or why ([ADR 0099](../../docs/adr/0099-reminding-clients-of-appointments.md)).
- **Closing.** Why, a summary, and what was reached against each outcome of the
  service's Impact framework.
- **Emergencies.** A safeguarding lead can ask whether someone has a restricted
  case, and open it for an hour with a reason that someone else checks.
- **The person's rights.** A copy of a case for someone on it to read and hand
  over, and erasure by hand, from CRM, or when a closed case's time is up.
- **For managers.** Up to 36 months of referrals, waits, caseloads, reasons and
  outcomes, which count every case and open none. A service's numbers can be
  recorded as results in Impact.
- **Settings.** Services with their own limits, assessments, and eight lists in
  the organisation's own words.

## What it keeps to itself

No case, client or note goes to the warehouse, CRM, Communications, webhooks,
API clients, agents or the Field App. Reporting gets counts by service and
month, with 1 to 4 withheld. Impact gets the numbers someone chooses to record
from one service, under the same rule.

## What it does not do yet

- Clients have no sign-in of their own. A reminder goes by email only.
- Partners refer through a form, and cannot see what came of it.
- A copy of a case is read and handed over by a person. Other people's names are
  not blacked out for them.

# ADR 0081: Case Management, and who may open a case

- **Status:** proposed
- **Date:** 2026-12-22, amended by [ADR 0092](0092-casework-counts-as-results.md)
  and [ADR 0099](0099-reminding-clients-of-appointments.md)
- **Deciders:** Aaron Gardner

## Context

Fairfold Case Management is for organisations that support people directly:
advice, housing, mentoring, family support. It holds the most sensitive
records in the product. A case says that a named person needed help, why,
and what was done about it.

[ADR 0037](0037-record-level-permissions.md) decided how a record is kept to
the people named on it, and how one is opened in an emergency. Contracts,
teams and the shared list filter were built from it. The rest was not, because
no tool had a record to restrict. This record says how Case Management uses
0037, what it changes in it, and four things 0037 left to the module:

1. Who can open a case that nobody has restricted?
2. Where are the person's own details kept?
3. How does a manager see totals for cases they may not open?
4. How does a person get a copy of their case, or have it erased?

## Options considered

For who can open a case:

1. **Everyone with the permission, unless someone restricts it.** What 0037
   describes. A case is open to every caseworker until a person remembers to
   close it off.
2. **Only the people and teams on it, unless the service says otherwise.**
   Nobody has to remember. An allocation that names the wrong team hides a
   case from the people who should see it.

For the person's details:

3. **A person record in CRM, like everyone else.** One record per person, and
   subject access, erasure and merging already reach it. Everyone who can
   read CRM can then see that this person is known to the organisation, and
   a person record needs an email address, which a child or a rough sleeper
   may not have.
4. **A record of their own in Case Management, which can be linked to CRM.**

For totals:

5. **Count only what the manager may open.** Always wrong, with no sign of it.
6. **A database function that counts every case and returns only numbers.**

## Decision

Options 2, 4 and 6.

### Who may open a case

- Every case has a list of the people and teams on it. By default nobody
  else can open it, find it or see that it exists. In 0037's words, a case is
  created, named and restricted in one transaction.
- Each service says who gets a new case: a **team that takes in new cases**,
  which is named on every one. The person who added it is named too.
- A service can be open to everyone who works on cases instead. An
  organisation with one small team may want that. Its cases can still be
  restricted one by one.
- Every route uses 0037's `reachable` rule. A caseload is a filter on what
  you can open, not a second way in, so there is one address for a case and
  one check. The `caseload` rule stays for tools that need it.
- Reading a case, or anything in it, writes an audit event. So does each case
  on a list.
- `tenant_admin` can set the tool up and see totals. It cannot open cases.
  An administrator who works on cases takes that role too, which is audited.

### Three roles

| Role              | Can                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| Case worker       | Read the cases they are on, take in referrals, and work on them                                    |
| Case manager      | The same, and decide referrals, allocate, move and reopen cases, and see totals                    |
| Safeguarding lead | Read and restrict cases they are on, open one in an emergency, and review others' emergency access |

Names are the organisation's to change. What "Safeguarding lead" can do is
fixed: no other role can be given emergency access, so the database can check
it without reading the organisation's own role settings.

### The rest of 0037, as built

Built here for every tool, in migration 0437:

- `app.open_break_glass()`, which a module's own open function calls. It
  checks the member, their role, a sign-in confirmed in the last 5 minutes and
  that someone else can review it, then writes the grant, the audit event and
  the alerts together.
- `app.break_glass_review` and `app.access_alert`, with an email for each alert
  that names nobody and links to the review page.
- `app.enable_reach_rls()`, which puts the four restrictive policies on a table.
- The member of each request, named to the database when its transaction
  starts, from the verified session. The restrictive policies read it. A job
  or script that names nobody sees no restricted record.
- Two platform routes for a case that nobody can open: one lists them by
  reference, one puts a chosen member on it. Whoever does it never sees the
  case.
- The reason a member gives in their own words is sealed, with a key made from
  `TPS_CONNECT_SECRET`, and shown only to whoever checks it.
- `reach_record_type` and `reach_record_id` on audit events. The audit log and
  its export leave out an event about a case the reader cannot open now.

Four differences from 0037:

- **Escalation is a daily job.** It alerts every administrator to emergency
  access nobody has reviewed after 3 days, and the reviewers to a case that
  nobody can open.
- **Subject access.** 0037 puts a case in the file when the member asking can
  open it, and holds it back otherwise. Here no case is ever in the file. Each
  one about the person waits for someone on it to release it or withhold it,
  with the date the request is due. The member who releases it makes the copy
  and gives it to the person dealing with the request. The file looks the
  same whether or not there was a case.
- **Asking whether there is a case.** 0037 says a hidden record and a missing
  one read alike, everywhere. Then nobody could open one in an emergency,
  because opening it takes its address. A safeguarding lead can ask, with a
  whole name or a reference, after confirming it is them. The answer is a
  reference, a service and a status. Asking is recorded on each case found,
  as `cases.case.looked_up`.
- **Totals.** 0037 leaves restricted records out of all totals. With cases
  restricted by default that would leave nothing. See below.

### The person's details

- `cases.client` holds the name, contact details, how it is safe to contact
  them and who to call. Only a name is required. It is not in CRM's lists,
  searches, mailings or reports.
- It can be linked to a CRM person, by someone who can read CRM, when they are
  the same person and both are meant to know it. CRM does not show the link.
- A client can be opened by whoever can open one of their cases.
- The names in a client record are the only place a name is kept. Lists and
  alerts elsewhere use the case's reference, a short random code. A running
  number would show that a hidden case exists.

### Copies and erasure

- Anyone who works on a case with a manager's permission can make a **copy of
  the case**: everything held, by section, for the person or their
  representative. It lists the files, and says which notes name other people,
  because someone must read it before it goes.
- Erasing a person linked to a client erases the client. A client with no CRM
  link is erased from the client's own page, with the same confirmation. Both
  call one approved function, which refuses to write to an erased client
  afterwards. It clears the names, notes, answers and files,
  and keeps the dates, service, stage and outcomes, which are what the totals
  are made of. Each case gets an event, which only someone who could open the
  case sees.
- A case still being worked on ends as it is erased, with the reason `erased`.
  Left as it was, it would count as open for ever and nobody could close it.
- A copy the person asked for comes first. Their cases cannot be erased by
  hand, or by the daily job, until someone has given it or withheld it.
  Erasing the person in CRM still goes ahead, and ends the request.
- **A legal hold comes before both** (ADR 0070). While the person a client is
  linked to is on hold, nobody can erase the client by hand and the daily job
  leaves their cases. The function takes the same lock as placing a hold, so
  the two cannot cross. A client with no CRM link cannot be put on hold.
- A closed case is erased the same way when its keeping time ends. The default
  is 7 years after it closed, and each service can set its own.
- **After a restore, both kinds are erased again** (ADR 0027). Re-applying the
  ledger now clears the cases of each person it lists. A client erased by hand
  is in no other tool, so they get a ledger row of their own,
  `case_client_erased`, with the client's id. A case whose time was up needs
  none, because the daily job finds it again.
- A client remembers every CRM record they were linked to before a merge,
  oldest first, so a chain of merges can be undone one at a time.

### What leaves Case Management

- Totals come from `cases.counts()`: how many were referred, opened, closed
  and waiting, by service and month, and how long people waited. It counts
  every case and returns numbers only.
- The warehouse has two tables, services and months. A number from 1 to 4 is
  left out and marked as withheld. The usual wait is left out when it is of
  fewer than 5 cases, counted by itself, because a case opened again adds to
  how many opened but not to the waits.
  Nothing else from Case Management goes there. Nothing goes to CRM,
  Communications, webhooks, API clients or agents.
- Case Management offers nothing to the Field App. ADR 0080 does not allow
  special category data on a phone, and notes about a person in need will
  often be that.

### Built from what is there

- Assessments are the form engine's versioned definitions, designed in the
  same editor as every other form. An answer stays with the version it was
  given to. Whoever is on the case reads all of it, as the person who filled
  it in does.
- Outcomes at closing are the outcomes of an Impact framework. A case records
  which were reached. It does not write to Impact, which holds measured
  results.
- Referrals from outside arrive through an ordinary public form. A service
  names the form, and its responses wait on the referrals page until a person
  takes one in. Nothing becomes a case by itself. They are read by whoever
  would be on the case the moment it was made: the service's intake team, or
  everyone who works on cases where the service is open to them all. Reading
  every form response in Forms is not needed, and does not help. Each one
  shown is recorded as a reading of that response.
- Lists such as referral sources, contact types and reasons for closing are
  settings, versioned like other configuration.

## Consequences

- A case nobody is on cannot be seen by anyone. The database refuses to
  leave a restricted case with nobody named, removing the last member of a
  team alerts the reviewers, and a reviewer can hand the case to someone else.
  Someone suspended, or whose role no longer reads cases, does not count as
  being on it.
- A mistake in the choice of team hides new cases from the right people. The
  settings page shows how many people are in each team, and says when it is
  none.
- Notes are not edited. A correction is a new note that points at the old one,
  so the record says what was known when.
- Volunteers and Governance can use what 0437 adds. Each needs its own
  access table and functions, as 0037 says.
- All of this is closed to real personal data until the independent security
  test, like the rest of the product.

## Dependency check

No dependency is added.

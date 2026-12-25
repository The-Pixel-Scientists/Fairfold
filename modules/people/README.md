# Recruitment

**First version, new in v1.0.** It has been tested on synthetic data only.

Fair recruitment, from the decision to recruit to an accepted offer.

Like every Fairfold tool, Recruitment works on its own or alongside the
others. It runs on the shared platform: accounts and permissions, an audit
log, the shared record of organisations and people, and the data warehouse.
See the [project README](../../README.md) for the whole suite and what is
built today.

Code name: `people`. The
[administrator guide](../../docs/admin/recruitment.md) says how to set it up
and use it, and [ADR 0077](../../docs/adr/0077-recruitment.md) says why it is
built as it is.

## What is built

- **An overview.** What is waiting: vacancies to approve, candidates to
  shortlist, interviews without a time, offers to answer, checks to see and
  candidates who have not been told the outcome.
- **Vacancies.** The post, why it is needed, what the advert says, its pay and
  when it closes. Someone else approves it, if the organisation wants that. A
  vacancy can be copied for the next time.
- **Adverts on the portal** for anyone to read, which close by themselves.
- **Applications** through a form the organisation builds in Forms, or a
  message where a job has no form, with the files a job asks for. Staff can add
  a candidate who applied another way.
- **Shortlisting without names.** Whoever shortlists sees numbers until it is
  finished: no names, contact details, files or answers that give someone
  away, on any page.
- **Scoring by several people** against the job's own criteria and the
  organisation's own scale. Each sees the others' scores after sending theirs.
- **Interviews.** The same questions for everyone, times that candidates
  choose for themselves, who came, and scores.
- **Offers**, answered on the portal, and what was seen before someone starts.
  A check is only ever recorded as seen: there is nowhere to put what it says.
- **Referees.** A vacancy can ask each candidate to name up to three on their
  own page. Naming someone emails nobody.
- **References**, asked for by email. The referee needs no account: a link opens
  the organisation's own questions, works once, and is not shown to anyone who
  shortlists ([ADR 0095](../../docs/adr/0095-references-from-people-with-no-account.md)).
- **Every choice and its reason**, by whom and when. No score moves or turns
  down anyone.
- **Equality monitoring** kept apart from applications, which candidates can
  read and withdraw. Reporting counts it by the year, with small groups hidden.
- **Deletion on the organisation's schedule.** What is held about a candidate
  goes a set number of months after their application ends, and the candidate
  can see the day.
- **Figures over time.** Applications each month, how far people got, where
  they heard, why they were not taken further, and how long a post takes to
  fill.
- **The candidate's own pages.** Where each application stands, interview
  times, the offer, their files, their referees and withdrawing.
- **On the shared record.** A person's applications show on their CRM page to
  staff who may see candidates, and never to someone shortlisting them without
  names.
- **Reporting.** Jobs, applications, moves, interviews and offers reach the
  data warehouse with no one named
  ([data contracts](../insight/docs/data-contracts.md#people-version-1)).

## What is not built yet

- Posting adverts to jobs websites.
- Calendar invitations for interviews. A candidate or panel member can link
  their own calendar ([ADR 0093](../../docs/adr/0093-a-members-own-calendar-link.md)).
- Looking for names inside what a candidate wrote. The portal asks people to
  leave them out.
- Staff records and payroll, which Fairfold leaves to other systems.
- Criminal record checks themselves. Fairfold records that a check was seen
  and never carries one out
  ([ADR 0041](../../docs/adr/0041-money-and-the-finance-boundary.md)).

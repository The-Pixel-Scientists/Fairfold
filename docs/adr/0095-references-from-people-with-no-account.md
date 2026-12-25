# ADR 0095: References from people with no account

- **Status:** proposed
- **Date:** 2026-12-25
- **Deciders:** Aaron Gardner

## Context

Recruitment records that references were seen, and leaves collecting them to
email. So what a referee wrote about someone sits in one manager's inbox, is
forwarded to the panel, and stays there long after the application it was for
has been deleted ([ADR 0077](0077-recruitment.md)).

A referee is not a member, a candidate or anyone else on the shared record.
They will answer once, and nobody will make an account to do that.

## Options considered

1. **Leave it to email.** Nothing to build, and nothing deletes what was
   written.
2. **Ask the referee to make an account.** The platform as it is would do, but
   most would not, and it would leave an account behind for each one who did.
3. **A link in an email that opens one page and works once.**

## Decision

Option 3 (migration 0476).

- A member who manages candidates gives a name and an email address. The
  organisation's own questions, a list in Recruitment's settings, are what the
  referee is asked. Each is kept as it was asked.
- **The email does not say who the reference is for, or which job.** A mailbox
  at work is often read by others, and may be read by the candidate's present
  employer. The page the link opens says both.
- The link's key names the organisation and holds a random secret. Only the
  secret's hash is kept, and only until the reference is given or refused. The
  key is in the part of the address that is never sent to a server, and the
  page takes it out of the address bar at once.
- The API looks for the hash in the organisation the key names, under
  row-level security as every request is. There is no new database role, and no
  function that reads across organisations.
- A link works for 21 days. Sending another ends the one before, and a person
  is sent five at most.
- **What a referee sends cannot be changed**, by them or by staff. The database
  refuses it. Staff can remove a whole reference, which is recorded.
- A link that was used, ran out, was replaced or was never real gets the same
  answer.
- Only people who manage candidates read a reference. It is kept off the pages
  of anyone who shortlists or interviews, and nobody shortlisting a candidate
  without names can open it.
- It is deleted, with the referee's name and address, when the candidate's
  record is.

## Consequences

- **A reference is left out of the file Fairfold makes when someone asks for
  their data.** UK law lets an organisation withhold a reference given in
  confidence for a job (Data Protection Act 2018, Schedule 2, paragraph 24).
  It does not have to, so the member answering the request decides whether to
  add it. The referee is told that people can ask.
- Whoever has the email can answer it. An address at the referee's work is the
  best check there is, and the form says so.
- A referee's name and address are held about somebody who did not give them to
  us. The page tells them who has them and when they are deleted, and they can
  say no without a reason.
- A vacancy can ask candidates to name their referees in the portal. They are
  held in a table of their own until a member asks for a reference, so that
  naming someone never emails them. The candidate can say that they want to be
  told first, and the member sees that before sending.
- Another tool can ask someone without an account to do one thing in the same
  way: a key that names the organisation, a hash that is found there, and no
  new role.

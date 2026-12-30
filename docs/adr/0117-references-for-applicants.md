# ADR 0117: References for applicants

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Some funders ask for someone who can speak for an applicant, most often for a
first grant to a small group or an award to a person. In Fairfold that meant
two text questions on the form and then an email from somebody's own mailbox.
What came back was kept there, out of reach of the retention rules and of
anyone else working on the round.

Recruitment already asks referees by link
([ADR 0095](0095-references-from-people-with-no-account.md)).

## Options considered

1. **A question type on the application form.** The names would be kept with the
   answers, and so would be shown to reviewers and copied into exports.
2. **Email every referee as soon as an application is sent.** Good for a round
   that needs them all. Most rounds need a reference for a few applicants, and
   the rest would trouble people for nothing.
3. **Applicants name people, and staff ask when they need to.**

## Decision

Option 3 (migration 0532), with the link, the email and the page as ADR 0095
has them.

- A round says how many referees each applicant names, from none to three. It
  is none until someone changes it. An applicant cannot send an application
  until they have named that many. Staff who send one for an applicant can.
- Naming someone emails nobody. An applicant can say that they want to be told
  first. A name can change until the application is sent. After that it can be
  taken out only if that person says no, or if more are named than the round asks
  for.
- Staff can ask someone the applicant did not name. The email and the page then
  say that the organisation is asking, and never that the applicant gave a name.
- Whoever asks says that they have told the applicant, for someone who was not
  named, for someone the applicant wanted to hear about first and for an address
  the applicant did not give. The API refuses the request without it. That they
  said so is kept with the reference and in the audit log (migration 0534).
- An applicant sees whether each person they named has answered or said no, and
  the page tells the referee so.
- When a referee answers or says no, whoever asked gets a task on the
  application. Its title names nobody, because a task outlives an erasure. No
  email is sent to staff.
- Staff can take out someone who was named and never asked, even once the
  application is over, for a person who asks to be left out.
- Nobody can name or ask the address of someone who works on the application.
- Staff can correct an address when they ask, and the name the applicant gave is
  corrected with it. With another name as well, it is somebody the applicant did
  not name, and is treated as one.
- The organisation writes its own questions, and four ship to start with. Each
  is kept with the reference as it was asked, so a later change does not alter
  what somebody answered.
- Only people who process applications (`grants.applications.triage`) see who
  was named or what was said. Reviewers do not, as a reference names people
  and a review may be blind. Each time the references are read it is recorded.
- The worker, which erases, cannot read what a referee wrote.
- The key starts `fcg_`, so that a referee's link for a job never opens the page
  for a grant or the other way round.
- Someone who has not answered a week before their link stops is reminded once,
  by email, while the application can still have a reference (migration 0589).
  Only the hash of a key is kept, and a new link would end the one they have, so
  the reminder has no link. It says which email the link is in. A new link may be
  reminded about again. The worker can read a referee's name and address for this.
- Whoever asks can say what the project is, in 300 characters. The referee reads
  it on the page, and it is never in an email.
- Staff can ask everyone the applicant named at once. Each is a request of its
  own, so one that is refused does not undo an email already sent to another.
  Nobody is asked automatically when an application is sent: a member decides,
  and the task for the answer goes to them.
- The two tools share the screens and the email. Each keeps its own tables and
  its own rules on who can read them.

### What a referee is told about confidence

UK law lets an organisation withhold a reference given in confidence for a job,
training, a volunteer role, an appointment to an office or a service (Data
Protection Act 2018, Schedule 2, paragraph 24). A grant is not on that list,
though an award that pays for training may be. So:

- The page tells the referee that the applicant is not shown it in Fairfold,
  and that a request for data may include what they write.
- The file Fairfold makes for a data request leaves references out, and a member
  decides whether to add them.

## Consequences

- The public page shows whoever holds a link the organisation, the applicant,
  the programme and the questions, until it is answered or runs out. A link that
  is used, out of date, replaced or made up gets the same answer.
- Whoever has the email can answer it, as in ADR 0095.
- A referee did not give us their own name and address. They are deleted when
  the applicant is erased, and staff can remove a reference before then, which
  takes out the name the applicant gave too.
- A reference does its work when the decision is made. It goes a year after the
  applicant is told, with everyone they named, or at the organisation's own
  period of 90 days or more. The year runs from a withdrawal, or from the round
  closing for an application never sent. A request nobody answered goes 90 days
  after its link stopped, even while the application is open, so a member who
  still wants that person asks again. A legal hold on the applicant keeps it all
  (migration 0588).
- An organisation has to decide for itself whether to tell applicants what was
  said. Fairfold does not show it to them.
- Rounds that need every reference before review still have to ask each person.
  Asking everyone at once could be added.

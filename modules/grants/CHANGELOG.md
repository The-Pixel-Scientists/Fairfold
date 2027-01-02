# Changelog

The tools are released together under Fairfold's own version number. What each
release brought is on the
[releases page](https://github.com/The-Pixel-Scientists/Fairfold/releases).

## v1.2.4

### Fixed

- Agents and API clients read a decision once it is released, and a person's name
  where the connection covers personal details.
- Taking back a request for changes puts back the answers and files last sent.
  Changes the applicant had not sent are kept beside them, for the applicant to
  read and in the history (migration 0740).
- A repayment recorded on a grant pays off what Payments has as owed on it, the
  first agreed first. One that covers more than one amount owed, or more than is
  owed, is recorded in parts.
- A withdrawn offer no longer counts as awarded on a round's or a programme's
  dashboard, in Decisions or in the figures a board reads about an organisation.
  Decisions says which offer was withdrawn.
- A withdrawn offer is worth nothing in reports and the warehouse, and is not a grant
  to hand over before its contact is erased. It is drawn for an audit sample only if
  something was paid on it. A board pack and an organisation's or a person's
  **Partner on** list say that it was withdrawn.
- A grant's whole page follows a change of its status, and a submission's whole page
  follows a request for changes sent or taken back. Neither needs reloading.
- Withdrawing an offer whose payment is in a payment run says to have the run
  cancelled or rejected, as a payment can be left out of a draft run only.
- A grant's original terms say they were kept when the first payment was sent to
  Payments or recorded as paid, as that payment may never have been paid.
- An applicant whose offer was withdrawn reads that in Your applications, and no
  longer that their grant page shows what is due.
- An applicant who sends changes reads that the changes were sent, and when.
- An applicant whose answers were saved, but whose connection dropped before the
  reply came, goes on writing. They are no longer told the answers were saved
  somewhere else.
- "What changed" has a button that closes it, as does every dialog that is still
  loading or could not load.

## v1.2.3

### Fixed

- An application sent back for changes keeps its answers and files as they were
  submitted. Staff read them until the changes are sent, and see each change
  before and after.
- A review says when the answers changed after it was given. Reviews close when
  the decision is released, and the score a decision was made on stays beside the
  score today.
- A draft is checked against its round again when it is submitted: the invitation,
  the wait after an earlier application, and whether the round is taking
  applications.
- **Late** is worked out from the round's own deadline, so extending the round
  clears it. Closing reminders go out again when a deadline moves.
- Staff see which questions an application was never asked, and each time a
  question stopped somebody.
- Staff are warned when another organisation has the same registered number, and
  see what else the same person sent in the round.
- **Asked for** adds up what each application asks for, not its budget, and says
  where the two differ.
- A second referee with the same mailbox as the first is refused.
- A vote can finish when a submission on its ballot is withdrawn. Staff see each
  decision beside its result before they publish, and a voter is told that the
  postcode is checked and not kept.
- A programme's set-up file carries who can apply and the day reviews are due.
- The release page says that a waiting list decision is final.
- No payment is sent while the schedule is more than the award, or once the offer
  is withdrawn. With Payments on, an instalment can't be marked paid by hand.
- Totals on Home, the ledger and exports count an award as it stands after
  variations, repayments and withdrawn offers. The grants CSV file has a **Paid
  back** column.
- A repayment like one recorded already asks first, and one can't be dated before
  the first payment.
- A grant's status applies from its own day, here, in 360Giving and on the public
  funding page.
- An approver is told when a raise passes the round's largest award or its budget.
  One past their own authority needs an administrator, or somebody whose
  authority covers it.
- The history keeps what each budget line and instalment said before, and the
  terms of every offer of an agreement (migration 0601).
- A budget or payment schedule can't be saved from an older copy.
- An ask for more time must give more time, and a grant can't end after 2100.
- A spending report for an earlier date no longer changes the running total, and
  spending before the grant's agreed start is refused.
- A fellow is told when their fellowship is paused, extended or ended early, and
  reviews due after an early end are called off.
- A grant's page shows its visits, and closing it says when a follow-up is not
  done.
- Unsaved answers on one device ask before they replace newer ones from another.
- The person who gave out a review is told when the reviewer declares an interest
  later.
- Writing to applicants and sending them reminders has its own permission, which
  **Programme manager** gives. Tick it in a role you have made or changed.
- A page left open while a colleague saved the same record is told so before its
  own save goes through: every part of setting up a round, each part of a
  submission and its grant, reviewers' scores, votes, labels and saved views.
- A variation is offered for approval only to somebody whose delegated authority
  covers it.
- Tabs, buttons and the link to an organisation's current record show only to
  somebody who can open what they lead to.

## v1.2.2

### Added

- Standard agreement terms for a programme, which each new agreement starts from
  (migration 0592).
- The payments, agreement, conditions, changes, dates and repayments of a grant
  made to a person are in the copy of their data (migration 0595).

### Fixed

- A payment the bank sent back stays late in the grant's checks and rating until
  a payment run holds it again.
- An award counts in the financial year of the day it was released where the
  funder is.

## v1.2.1

### Added

- What each reviewer wrote, and what the budget comes to, beside a decision as it
  is recorded.
- Feedback that can be corrected after a decision is out, with what it said before
  kept (migration 0587).
- References asked for all at once, one reminder a week before a link stops, and a
  period after which references are deleted (migrations 0588 and 0589).
- How grants are doing and the Scorecard, for somebody who cannot open an
  application (migration 0585).
- An agreement shows the time of each signature, a fingerprint of what was signed,
  signatures that a change ended, who can still sign, and any other organisation a
  signer applies for.
- Emails when a change means signing again, when conditions change after
  acceptance, and to whoever offered an agreement once it is accepted. An
  invitation says when a signature is wanted, and an email about an agreement
  links to it.

### Fixed

- Lists of submissions no longer say **Check eligibility** where the form asks no
  eligibility question.
- The portal asks a grantee for each condition that holds back a payment, and says
  which payment and how much.
- Changing the payments or conditions warns first that signatures will end.
- The payments of a grant are read again when its agreement or conditions change.
- The audit log keeps what each condition said before and after a change.
- A payment on a grant with no agreement asks first, where the organisation usually
  asks more than one person to sign.
- An import reads a currency code in small letters.

## v1.2.0

### Added

- What each score on a rubric means, shown to reviewers as they choose, and
  starting from a rubric used before (ADR 0128).
- Score patterns for a round: heat maps of where applications are strong and weak
  and where reviewers disagree, and who marks high or low.
- Adjusted scores, which allow for reviewers who mark high or low, beside the
  scores as given. Off until a programme manager chooses them for a stage
  (ADR 0129).
- Reasons for declining or waitlisting an application, from the organisation's
  own list and counted by programme and round, and feedback the applicant reads
  once the decision is released (ADR 0115).
- Where a programme funds, and a page in the portal that checks the open rounds
  against what a visitor says before they sign in (ADR 0116).
- References for applicants: how many referees a round asks each to name, the
  organisation's own questions, and an emailed link that a referee answers once
  without an account (ADR 0117). The applicant sees whether each has answered, and
  can replace one who said no. Whoever asked gets a task when it arrives.
- Agreements that more than one person signs, each as themselves with their name
  and role. If the terms change before everybody has signed, they sign again
  (ADR 0121).
- How every live grant is doing, on one page: late reports and payments,
  conditions holding a payment up, high risks, end dates gone by and reports to
  review, with one answer from each grant's latest report.
- How many applications are being written in each open round, as counts alone.
- How long decisions take, on the dashboards of a round and a programme.
- Red, amber and green ratings for live grants, worked out from their records by
  thresholds each organisation sets, with the reason beside each and a way to set
  one by hand for a time (ADR 0126).
- A scorecard for every programme, with a heat map of what the checks find. Every
  figure opens the grants behind it (ADR 0127).
- An email dropped on a grant, an application or a conversation is kept there
  with its attachments (ADR 0110).

### Changed

- A stage's weights, scales, criteria and score descriptions are fixed from the
  first score a reviewer saves, even in a draft. Before, a new weight changed
  totals already given.
- An award's payments wait until its decision is released to the applicant.

### Fixed

- The 360Giving file and published figures show an award at the amount it was
  changed to, and leave out one whose offer was taken back.
- The board pack gives an award as it stands after a variation.
- Withdrawing an application clears any reasons and feedback never released.
- A saved view's CSV holds the same submissions as the list.
- A new award is no longer called ready to close, and an application whose
  decision is sent offers no way back and no extra time.
- Decision emails queued moments ago are shown as on their way.
- Changing an answer from Check your answers goes back there.

## Up to v1.1.2

### Added

- One funding round end to end: programmes and rounds, application forms,
  the applicant portal, eligibility checks, blind assessment, private
  decisions, release to applicants, and 360Giving and warehouse exports.
- File attachments on applications, scanned for viruses before they are kept.
- Reasonable adjustments: more time for an applicant, and staff submitting an
  application for one.
- Optional equality monitoring, answered with consent and kept apart from the
  application.
- Reminders for applicants before a round closes, for reviewers whose
  reviews are overdue, and for grantees whose progress reports are overdue,
  with a note to whoever asked for a report when it is escalated. Each round
  has a Reminders screen for the switches, the timing and the words. Staff
  with no person record in the CRM get no reminder; the history shows it as
  not sent, with no address.
- The period a progress report covers, and indicators from Impact as
  questions in a round's report form.
- Notes for staff, and conversations with an applicant about an application or a
  grant: any number, with everyone who works on it or one of them, sent as email
  and answered by email or in the portal (ADR 0096).
- Owners, labels and saved views for the submissions list.
- CSV exports and board packs.
- Browsing programmes before signing in.
- Fellowships: awards to people for a set time, with hosts, supervisors,
  reviews, extensions, pauses and a stipend.
- Community votes: rounds where local people or members say what they would
  fund, from the register to the results.
- A programme's set-up file carries its kind, flow, labels, saved views,
  reminders, reviewers, progress report form and the funder's own fields. An
  import matches them to what the funder has, says what it left out, and never
  gives a looser flow than the file's.

### Changed

- Grants is off for a new funder until someone switches it on, like every
  tool. A one-off step keeps it on for funders that existed before.
- A flow reads the questions of the round's application form, never those of
  its equality monitoring form.
- The 360Giving file publishes only identifiers staff have verified, and
  lists recipients without one.

### Security

- Every table is isolated by tenant in the database.
- Decisions stay private until released, and releasing them asks you to
  confirm it is you.
- Reviewers never see identity answers or files.
- State changes, decisions, file downloads, exports and staff reads of an
  application are audited.

# Due diligence risk

Due diligence raises signals on each application and organisation, so
a colleague looks before relying on a check. Each follows rules your funder
sets. A signal never rejects, holds or decides anything: it says what it
found and what your rules ask for next. A colleague gives the organisation
its risk rating.

## Who can do what

| Task                                                                | Permission                        | Roles that have it                       |
| ------------------------------------------------------------------- | --------------------------------- | ---------------------------------------- |
| Set the risk rules and the country list                             | Manage due diligence checklists   | Due diligence officer                    |
| See signals, the check queue, enter an income, rate an organisation | Complete due diligence checklists | Due diligence officer                    |
| Plan a visit, see the visit calendar                                | Record monitoring visits          | Due diligence officer, Programme manager |

Saving the rules, entering an income and giving a rating are each recorded
in the [audit log](audit-log.md). The log keeps codes and the thresholds that
changed, never an income figure.

## The rules

Open **Due diligence**, then **Risk rules**. Leave a threshold blank to switch
its signal off.

- **Confirmed sanctions match.** Shows once a colleague has confirmed a match
  with the sanctions list. It is always on. If you use Payments, whoever may
  approve a payment run sees a confirmed match, and one nobody has settled, on
  the run that pays that payee. Nobody else in Payments is told. It does not
  stop the run.
- **Country risk.** Score each country from 0 (lowest risk) to 100 (highest).
  Paste the list one country a line: its name or two-letter code, a comma,
  then its score. If your index scores higher for lower risk, as a
  corruption perceptions index does, tick the box to turn the scores round as
  they save. An application whose countries of work include one at or over
  **Flag at a score of** is flagged. Say where the scores come from, so
  colleagues know how current they are, and what to ask for when it is
  flagged.
- **Grant size against income.** The amount asked is the application's
  budget total, or the amount awarded when it has no budget. It is compared
  with the organisation's latest income: the registers' figure, or one your
  team entered, whichever has the later year end. An ask over the percentage
  you set is flagged. Figures in different currencies are not compared.
- **Earlier reports outstanding.** Lists progress reports overdue on the
  organisation's other grants.
- **When checks run out.** How many months a finished checklist stays good,
  and how many days before that the queue warns. Saving the answers again
  renews a check.

## On an application and an organisation

An application's **Due diligence** page starts with its **Risk** panel: the
organisation's rating, the rating the signals suggest, and each signal with
what it found. The organisation's page shows the same rating with its
incomes, each of its applications that raises a signal, and its earlier
ratings one click away. Its record in CRM shows the rating among its checks.

To rate an organisation, choose **Rate the organisation** and pick a rating.
The signals' suggestion is the highlighted choice: none flagged suggests the
lowest rating, one the middle and more the highest. A confirmed sanctions match
suggests the highest on its own. Each rating keeps the
signals flagged when it was given. To call the ratings something else, change
the words under **Risk ratings** in **Settings**.

To add a figure the registers do not hold, choose **Enter an income** and give
the amount, its currency, the year end and where it came from.

When two organisations are merged, the one you keep also shows the screening,
matches, incomes and ratings of the one merged into it. Its rating is the
newest that either was given.

Ratings and entered incomes are kept for 6 years from the day they were given,
and a nightly job then deletes them. An organisation nobody has rated since then
shows no rating.

## The check queue

**Checks** lists every checklist your team has started on an application:
those that have run out first, then those running out soon, then those in
progress, then those finished. The figures at the top count each. Filter by
where a check stands or by the organisation's rating, and download the list.

**Complete** means every question has an answer, not that every answer is good.
Beside it, the list counts the answers that are No, and the dates that have
passed on a question that asks when something runs out, such as "Insurance
expires on".

Saving a checklist keeps what it said before in its **History**, below the
answers, with who changed it and when. A visit's page has the same.

## The visit calendar

**Visit calendar** shows monitoring visits a month at a time. To plan one,
record the visit and tick **Planned, not yet made**, with the date it is
planned for. Untick it once the visit has taken place. Under **Visits**,
**Add these to your calendar** puts the ones coming up in your own calendar. A
[private link](your-calendar.md) puts in the ones you are going on, and moves
them when they change.

Under **Who is going**, tick the staff making the visit, and choose a checklist
if there is one to fill in. With [Field App](field-app.md) on, they can take the
visit out on a phone and fill it in with no signal.

A visit recorded for an application shows on its grant's page, with how many
follow-ups are still open. Whoever closes the award is told when a follow-up
has not been done. It does not stop them closing it.

## Not yet available

The signals are not yet in the warehouse snapshot. They arrive with the
warehouse's next naming change.

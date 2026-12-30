# ADR 0129: Allowing for harsh and generous reviewers

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

Some reviewers mark low and some mark high. When each application is read by
only a few of them, an application's mean depends partly on who it was given
to. Funders deal with this in a spreadsheet, or don't.

Constraints:

- A round may have five reviewers and twenty applications. The method has to
  behave with that little to go on, and say when it can't.
- The scores reviewers gave are the record. They are always shown and never
  changed.
- The funder chooses whether to use adjusted scores, and people make every
  decision.
- It has to be explained on the screen, in plain words, to somebody who will be
  asked about it by a trustee.

## Options considered

1. **Standard scores** (each reviewer's scores less their own mean, over their
   own standard deviation). The usual spreadsheet method. It assumes everyone was
   given equally good applications, so a reviewer handed the strongest ones is
   marked down for it. With five scores, the standard deviation is mostly noise.
2. **Rank within each reviewer.** Has the same flaw, and throws away how far
   apart the scores were.
3. **Compare reviewers only on the applications they share, by averages.** Sound,
   but a reviewer with two shared reviews gets as large a correction as one with
   twenty.
4. **A linear mixed model**: each total is its application's own level, plus how
   high or low its reviewer marks, plus chance.

## Decision

Option 4 (migration 0548).

### The sum

- The model is `total ~ 0 + application + (1 | reviewer)`: applications are fixed
  effects and reviewers are random intercepts, fitted by restricted maximum
  likelihood. It runs on weighted totals, inside one stage.
- A reviewer's predicted intercept, rounded to two decimal places, is taken from
  every total they gave. The prediction shrinks towards nothing when they share
  few reviews with others, or when the scores are noisy.
- It moves a reviewer's scores up or down by one amount. It never stretches them,
  so their own order of applications never changes.
- An adjusted score can fall a little outside the rubric's scale. It is not
  pulled back, because then the sums on the screen would not add up.

### When it is used

- It needs at least three reviewers with at least five shared reviews each. A
  review is shared when somebody else also scored that application. Below that,
  scores count as given and the screen says why.
- It stops at 150 such reviewers at a stage. The work grows with the cube of them
  and is done while the page waits: at 150 it takes about a seventh of a second.
  Past that, scores count as given and the screen says why.
- A reviewer with fewer shared reviews keeps their scores as given while the
  others are adjusted.
- Each stage has its own switch, off by default. Someone who manages programmes
  sets it, and the audit log and the round's history record each change.
- The switch changes one thing: the decisions page lists applications by their
  adjusted score, with the score as given beside it. Nothing is stored. The
  adjustment is worked out from the submitted reviews on each read.

### What people see

- **Score patterns** shows applications by criterion and applications by reviewer
  as heat maps, with the number in every cell. It shows how each reviewer marks,
  and every mean as given beside its adjusted one, with its place in each order.
- It says when the same reviewers scored everything, because then no place can
  change, and when reviewers fall into groups that share no applications, because
  then the groups cannot be compared.
- Totals, means and ranges are kept exact and each is rounded once, as it is shown. A
  mean can so be 0.01 from the mean of the rounded totals beside it.
- Places are settled before means are rounded to be shown, on this page and on the
  decisions page. Two that look level can be in different places.

### What is kept from somebody

- Someone who assigns reviews may be reviewing too. Until they submit their own
  review of an application, its scores are left out of the patterns, the spread,
  the workload page, the decisions page and reports on scores for them. A saved
  report and a dashboard run for whoever opens them, so they follow this too.
  Whether a report left anything out is said of the whole table and never of its
  filters.
- Where they declared a conflict of interest on it, its scores stay left out.
- Those scores are left out before any sum is done. A reviewer's adjustment would
  otherwise say something about a score the reader is not to see. So the reader's
  figures can differ a little from a colleague's, and the pages say so.
- The decisions page is the exception. It is the round's one list, so everyone
  reads it with the same adjustments and in the same order, and a hidden
  application's row shows no score and comes last (#899). An adjustment comes from
  how the reviews of one application differ from each other. How high they are
  cancels out, so it can't say what the hidden application was given.
- They can't take themselves off a review once somebody else has scored that
  application, because that would show them the scores. A colleague can.

## How it was checked

- **By hand.** A small worked example is in the unit tests.
- **Against R.** On 36 made-up rounds with 267 reviewers, the largest difference
  from lme4 (R 4.3.3) was under a hundred-thousandth of a hundredth of a point.
- **Against Python.** On a fixed set of 26 reviews, lme4, statsmodels and this
  code agree to six digits. That set is in the unit tests.
- **Whether it helps.** Over 1,200 simulated rounds for each design:
  - With fewer than about five reviews each, adjusting made scores slightly worse
    when reviewers barely differed.
  - From five each, it helped at typical differences, and cost at most 0.007 of a
    point when there was no difference to find.
  - Where reviewers differed by about half a point, it put 2 to 4 percentage
    points more of the right applications in the top third.

So it makes a modest difference to who is near the line. It is not a cure for a
weak rubric or too few reviewers.

## Consequences

- The method cannot tell a strict reviewer from one who is right. The screen says
  that, and asks people to read the reviews.
- Choosing after the scores are in could be a way to pick a result. The screen
  says it is fairest to choose first, and the history shows when it was done.
- Somebody who was never assigned to an application can read its scores and then
  be assigned to it. Small funders need that, and the audit log shows the order.
- The switch is not in the programme set-up file. Each round chooses for itself.
- Exports, reports and the reporting data use the scores as given, never the
  adjusted ones. Which of them a report counts is set out above.
- The mean across several review stages adjusts only the stages that use it.

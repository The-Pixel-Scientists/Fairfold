# ADR 0128: What each score means, and a rubric that stays put once used

- **Status:** proposed
- **Date:** 2026-12-29
- **Deciders:** Aaron Gardner

## Context

A rubric gave each criterion a weight, a scale and some guidance. Nothing said
what a 3 was, so two careful reviewers could read the same application the same
way and score it differently. Funders also typed the same rubric again for
every round.

There was a fault underneath. A review's weighted total is worked out from the
rubric each time it is read, so changing a weight after reviews were in changed
totals that reviewers had already given, and said nothing about it.

## Options considered

1. **A library of rubrics that stages point at.** One change would reach every
   round that used it, including finished ones, unless each kept a copy.
2. **Versions of a rubric**, as application forms have. Right for a form that
   thousands of people are part way through. More than a stage's five criteria
   need.
3. **A rubric belongs to its stage, can be copied from any other, and its
   scoring is fixed from the first score saved.**

## Decision

Option 3 (migration 0547).

- A criterion can describe every score on its scale, in up to 300 characters
  each. A funder can describe all, some or none of them.
- The reviewer sees each description beside its score while choosing, and
  beside the score they gave once the review is submitted.
- **Start from another rubric** copies the criteria, weights, scales,
  descriptions and questions from any stage of any round. The copy is separate:
  a change to one never reaches the other. Nothing is saved until the person
  saves.
- Once one score is saved at a stage, in a review submitted or not, its weights,
  scales and descriptions cannot change, and no criterion can be added or taken
  away. The API says so in words and the database refuses it by every other route.
  A first version waited for a submitted review. A manager could then reword a 4
  under a reviewer who had already chosen it.
- A criterion's name, its guidance and the order can still change, for a
  spelling mistake or a clearer sentence.
- New words go under scores already given, so the rubric page asks first and lists
  what changes (#965). A reviewer who has not submitted sees which criteria and
  questions changed since they last scored or answered them. A move up or down the
  list counts as a change. Which ones is read from the times on the rows, so a
  criterion or a score saved as it was keeps its time.
- Until then a rubric can change under somebody who has a review open. A review is
  saved and submitted with a mark of the rubric it was read with. If that has
  changed, the API refuses its first scores, and the submission, and asks the
  reviewer to reload the page and check. Later saves go through, because only
  wording can have changed by then and refusing one would lose what they typed.
- The programme set-up file carries the descriptions.

## Consequences

- No score or total that has been given can change through the rubric.
- A funder who needs different scoring part way through adds another stage.
- Someone could still reword a criterion's name to mean something else, and a
  review already submitted cannot be changed. The configuration history shows who
  changed it, and from what.
- Rounds where scoring has started can't have descriptions added to them.
- A reviewer who saves one score to try the page out fixes the rubric for everyone.
  The way on is another stage, started from this rubric.

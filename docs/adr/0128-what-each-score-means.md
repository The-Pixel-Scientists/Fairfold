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
   scoring is fixed from the first submitted review.**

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
- Once one review is submitted at a stage, its weights, scales and descriptions
  cannot change, and no criterion can be added or taken away. The API says so in
  words and the database refuses it by every other route.
- A criterion's name, its guidance and the order can still change, for a
  spelling mistake or a clearer sentence.
- Until then a rubric can change under somebody who is scoring. A review is sent
  with a mark of the rubric it was read with. If that has changed, the API refuses
  the submission and asks the reviewer to check their scores.
- The programme set-up file carries the descriptions.

## Consequences

- No score or total that has been given can change through the rubric.
- A funder who needs different scoring part way through adds another stage.
- Someone could still reword a criterion's name to mean something else. The
  configuration history shows who changed it, and from what.
- Rounds that already have reviews can't have descriptions added to them.

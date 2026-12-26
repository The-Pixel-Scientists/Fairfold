// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which of a round's form versions are its equality monitoring form's. They
// share one run of versions with the application form, and the round names
// only the version it uses (migration 0121). An earlier or a newer version of
// the monitoring form is still never the application form, so it is told by
// its questions: a monitoring form asks nothing but monitoring questions,
// which count only in totals (ADR 0032).

import type { FormDefinition } from '@pixel-scientists/domain/forms';

/** In SQL, where a definition asks something only counted in totals, and where it asks anything else. */
export const TOTALS_QUESTION = '$.sections[*].fields[*] ? (@.audiences == "aggregate_only")';
export const OTHER_QUESTION =
  '$.sections[*].fields[*] ? (@.type != "content" && !(@.audiences == "aggregate_only"))';

/** The newest version whose form is not a monitoring form's, from a newest-first list. */
export const newestApplicationForm = <Row extends { definition: unknown }>(
  versions: readonly Row[],
): Row | undefined =>
  versions.find(
    ({ definition }) => definition !== null && !asksOnlyForTotals(definition as FormDefinition),
  );

/** Whether a form asks monitoring questions and nothing else. */
export function asksOnlyForTotals(definition: FormDefinition): boolean {
  const questions = definition.sections
    .flatMap(({ fields }) => fields)
    .filter((field) => field.type !== 'content');
  return questions.length > 0 && questions.every((field) => field.audiences === 'aggregate_only');
}

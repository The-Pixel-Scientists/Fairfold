// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A rubric can change until the first score on it is saved, and its wording
// after that (ADR 0128), so a reviewer may have open one that has since been
// rewritten. A review is read with a short mark of the rubric it shows, and
// saved and submitted with the same mark, so the server can tell.

import type { Criterion, ReviewQuestion } from '../../contracts/index.ts';

/** A mark that differs when anything a reviewer reads in the rubric does. It is no secret and proves nothing. */
export function rubricMark(
  criteria: readonly Criterion[],
  questions: readonly ReviewQuestion[],
): string {
  const words = JSON.stringify([
    criteria.map(({ id, label, guidance, weight, scaleMin, scaleMax, scoreWords }) => [
      id,
      label,
      guidance,
      weight,
      scaleMin,
      scaleMax,
      scoreWords ?? [],
    ]),
    questions.map(({ id, label, guidance, required }) => [id, label, guidance, required]),
  ]);
  // FNV-1a, run twice from different starts.
  const from = (start: number) => {
    let mark = start;
    for (let index = 0; index < words.length; index++) {
      mark = Math.imul(mark ^ words.charCodeAt(index), 0x01000193) >>> 0;
    }
    return mark.toString(16).padStart(8, '0');
  };
  return from(0x811c9dc5) + from(0x5bd1e995);
}

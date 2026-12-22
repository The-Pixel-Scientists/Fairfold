// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fellowships as a CSV file: every one the filters match, one row each,
// dates as ISO days.

import { csvText } from '@pixel-scientists/domain/platform';

import { fellowshipStandings } from '../../contracts/index.ts';
import type { FellowshipRow } from '../../contracts/index.ts';

export const fellowshipsCsv = (rows: readonly FellowshipRow[], fellow: string, host: string) =>
  csvText(
    [
      'Submission id',
      fellow,
      'Title',
      host,
      'Programme',
      'Round',
      'Cohort',
      'Standing',
      'Starts',
      'Ends',
      'Next review due',
    ],
    rows.map((row) => [
      row.submissionId,
      row.fellow,
      row.title,
      row.host ?? '',
      row.programme.title,
      row.round.title,
      row.cohort ?? '',
      row.standing === null ? 'To set up' : fellowshipStandings[row.standing],
      row.startsOn ?? '',
      row.endsOn ?? '',
      row.nextReview?.dueOn ?? '',
    ]),
  );

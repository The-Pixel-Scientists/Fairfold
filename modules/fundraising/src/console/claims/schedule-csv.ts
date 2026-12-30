// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A claim's gifts as files with the columns of HMRC's schedule, in HMRC's
// order: https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations

import { csvText } from '@pixel-scientists/domain/platform';

import { SCHEDULE_LINES } from '../../contracts/index.ts';
import type { ClaimSchedule, ScheduleLayout } from '../../contracts/index.ts';

const HEADINGS = [
  'Title',
  'First name',
  'Last name',
  'House name or number',
  'Postcode',
  'Aggregated donations',
  'Sponsored event',
  'Donation date',
  'Amount',
];

export interface ScheduleFile {
  readonly name: string;
  readonly text: string;
  readonly lines: number;
  /** What its lines come to, in pence, to check against HMRC's spreadsheet. */
  readonly totalMinor: number;
}

/**
 * One file for each part HMRC takes, because a schedule holds 1,000 lines at most.
 * The name says where the lines are one for each donor, so the two are told apart.
 */
export function scheduleFiles(
  { number, lines }: ClaimSchedule,
  layout: ScheduleLayout = 'gift',
): ScheduleFile[] {
  const parts = Math.max(1, Math.ceil(lines.length / SCHEDULE_LINES));
  const by = layout === 'donor' ? '-by-donor' : '';
  return Array.from({ length: parts }, (_, part) => {
    const held = lines.slice(part * SCHEDULE_LINES, (part + 1) * SCHEDULE_LINES);
    return {
      name: `gift-aid-claim-${String(number)}${by}${parts === 1 ? '' : `-part-${String(part + 1)}`}.csv`,
      text: csvText(
        HEADINGS,
        held.map((line) => [
          line.title,
          line.firstName,
          line.lastName,
          line.house,
          line.postcode,
          '',
          '',
          line.date,
          line.amount,
        ]),
      ),
      lines: held.length,
      totalMinor: held.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0),
    };
  });
}

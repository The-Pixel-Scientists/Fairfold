// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a progress report's state means to the grantee, in the same words on
// every page that lists it.

import type { ApplicantReport } from '@pixel-scientists/grants/contracts';
import type { TagTone } from '@pixel-scientists/ui';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

const dateFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2027-06-30` as "30 June 2027". */
export const reportDate = (date: string) =>
  dateFormat.format(new Date(`${date.slice(0, 10)}T00:00Z`));

export function reportStanding(
  report: Pick<ApplicantReport, 'state' | 'step' | 'writable' | 'opensOn'>,
): { words: string; tone: TagTone } {
  if (report.state === 'accepted') return { words: 'Accepted', tone: 'success' };
  if (report.state === 'submitted') return { words: 'Sent, waiting for the funder', tone: 'info' };
  if (report.state === 'returned') return { words: 'Sent back to you', tone: 'warning' };
  if (!report.writable) return { words: `Opens ${reportDate(report.opensOn)}`, tone: 'neutral' };
  if (report.step === 'overdue' || report.step === 'escalate') {
    return { words: 'Overdue', tone: 'danger' };
  }
  return { words: 'Ready to write', tone: 'warning' };
}

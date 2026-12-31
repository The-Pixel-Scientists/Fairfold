// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The messages about a grant's dates and what was first agreed, in the words
// of docs/CONTENT-STYLE.md: what is wrong and how to fix it.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const termsMessages = {
  date: 'Enter a real date, such as 30 11 2026.',
  farOff: 'Enter a date before 2101. Check the year.',
  endBeforeStart: 'Enter an end date the same as or after the start date.',
  notYet: 'Enter the day it happened. It cannot be in the future.',
  reason: 'Say why the date needs to change.',
  reasonTooLong: 'Keep the reason to 2,000 characters or fewer.',
  hiddenCharacters: 'Remove hidden characters.',
  useNewDates:
    'The grantee has accepted the agreement, so its dates change once somebody approves new ones. Ask for new dates instead.',
  heldByFellowship: 'These dates come from the fellowship. Change them on the fellowship.',
  closedDates: 'This award is closed, so its agreed dates can no longer change.',
  originalFixed: 'What was first agreed is kept as it was, so it can no longer change.',
  notFixedYet:
    'Nothing has been agreed with the grantee yet, so there are no first dates to enter. Set the dates agreed now.',
  sameDates: 'These are the dates agreed already. Change one of them.',
  datesWaiting:
    'New dates are waiting for approval already. Settle them before you ask for others.',
  reportSent: 'This report has been sent, so its due date no longer moves.',
  sameDueDate: 'The report is due on that day already. Enter another date.',
} as const;

export type TermsMessage = (typeof termsMessages)[keyof typeof termsMessages];

/** Options that attach a catalogue message to a check. */
export function says(message: TermsMessage) {
  return inOurWords(message);
}

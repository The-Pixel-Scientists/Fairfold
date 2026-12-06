// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports' messages, in the words of docs/CONTENT-STYLE.md: what is
// wrong and how to fix it. None repeats a submitted value.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const reportMessages = {
  title: 'Enter a title, such as Year 1 report.',
  titleTooLong: 'Enter a title of 120 characters or fewer.',
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  dueOn: 'Enter the date the report is due.',
  body: 'Write your report.',
  bodyTooLong: 'Keep your report to 1,800 characters or fewer. Send more in a message.',
  reason: 'Say what the applicant needs to change.',
  reasonTooLong: 'Keep the reason to 1,500 characters or fewer.',
  notAwarded:
    'This application has no award, so it owes no reports. Record an award in its decision first.',
  alreadySent: 'This report has been sent, so it cannot be removed.',
  notSent: 'This report has not been sent, or has been reviewed already.',
  notOpen: 'This report has been sent and is waiting for the funder, or has been accepted.',
  tooMany: 'An award can owe up to 40 reports. Remove one first.',
  nothingToChase: 'This report has been sent or accepted, so there is nothing to chase.',
} as const;

export type ReportMessage = (typeof reportMessages)[keyof typeof reportMessages];

/** Options that attach a catalogue message to a check. */
export function says(message: ReportMessage) {
  return { error: message, params: catalogueParams };
}

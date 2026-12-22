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
  coversBoth: 'Enter both the first and last day the report covers, or neither.',
  coversOrder: 'Enter a last day the same as or after the first day.',
  reason: 'Say what the applicant needs to change.',
  reasonTooLong: 'Keep the reason to 1,500 characters or fewer.',
  sectionNote: 'Say what to change in this section, or leave its box empty.',
  sectionNoteTooLong: 'Keep each section’s note to 1,000 characters or fewer.',
  sectionTwice: 'Give each section one note.',
  unknownSection: 'This report’s form has no such section. Reload the page and try again.',
  notAwarded:
    'This application has no award, so it owes no reports. Record an award in its decision first.',
  alreadySent: 'This report has been sent, so it cannot be removed.',
  notSent: 'This report has not been sent, or has been reviewed already.',
  notOpen: 'This report has been sent and is waiting for the funder, or has been accepted.',
  tooMany: 'An award can owe up to 40 reports. Remove one first.',
  nothingToChase: 'This report has been sent or accepted, so there is nothing to chase.',
  notYetOpen: 'This report is not open yet. You can write it from the date it opens.',
  noFiles:
    'A progress report form cannot ask for files. Remove the file question, and ask grantees to send files in a message.',
  heldByCondition:
    'A condition of the award waits for this report. Change or remove that condition before you remove the report.',
} as const;

export type ReportMessageKey = keyof typeof reportMessages;

export type ReportMessage = (typeof reportMessages)[keyof typeof reportMessages];

/** Options that attach a catalogue message to a check. */
export function says(message: ReportMessage) {
  return { error: message, params: catalogueParams };
}

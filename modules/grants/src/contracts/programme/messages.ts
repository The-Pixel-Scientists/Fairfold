// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programme set-up's validation messages, in the words of
// docs/CONTENT-STYLE.md: what is wrong and how to fix it. None repeats a
// submitted value. Each is attached with says(), which marks it as written
// from a catalogue, so messageForIssue() shows it on both sides.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const programmeMessages = {
  programmeTitle: 'Enter a title for the programme.',
  programmeSummary: 'Enter a summary for applicants.',
  roundTitle: 'Enter a title for the round.',
  stageName: 'Enter a name for the stage.',
  criterionLabel: 'Enter a label for the criterion.',
  questionLabel: 'Enter the question.',
  reviewKindName: 'Enter a name for the kind of review.',
  subject: 'Enter a subject for the email.',
  body: 'Enter the text of the email.',
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  closesAfterOpens: 'Enter a closing date and time after the opening date and time.',
  amountPositive: 'Enter an amount of more than 0.',
  amountTooLarge: 'Enter an amount of 1,000,000,000 or less.',
  sameCurrency: 'Give the budget and both award limits in the same currency.',
  currencyNotTaken:
    'Choose a currency your organisation awards in. An administrator can add more in Settings, Currencies.',
  currencyFixed: 'The currency cannot change once anyone has started an application to the round.',
  awardMaximum: 'Enter a largest award the same as or more than the smallest award.',
  budget: 'Enter a budget the same as or more than the largest award.',
  ladderDays: 'Enter a whole number of days from 1 to 365.',
  stageNamesUnique: 'Give each stage a different name.',
  fileStage:
    'The file names a round or a stage it does not have. Download it again and import that.',
  filePaths:
    'Two paths join the same stages, a path goes nowhere, or a path does not say when it needs sign-off. Fix the file, or download it again.',
  fileReminderWords: 'The file holds the words of a reminder, not its template.',
  listedOnce: 'List each one only once.',
  scale: 'Enter a lowest score that is less than the highest score.',
  scoreWords: 'Describe every score from the lowest to the highest, or leave them all out.',
  mergeFields: 'Use only the merge fields listed for this email, written like {{given_name}}.',
  serviceEmailOnly: 'Choose service email. Decision and reminder emails are never marketing.',
} as const;

export type ProgrammeMessage = (typeof programmeMessages)[keyof typeof programmeMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: ProgrammeMessage) {
  return inOurWords(message);
}

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// impact's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const impactMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  listedOnce: 'List each item once.',
  frameworkName: 'Enter a name for the framework.',
  outcomeName: 'Enter a name for the outcome.',
  indicatorName: 'Enter a name for the indicator.',
  outcomes: 'Add from 1 to 50 outcomes.',
  indicators: 'Add up to 150 indicators.',
  indicatorOutcome: 'Choose an outcome from this framework for each indicator.',
  unit: 'Choose a unit: a count, people, a percentage, money, hours or another number.',
  unitLabel:
    'Only a count or another number takes its own unit name. Remove the name, or change the unit.',
  direction: 'Choose whether a higher or a lower figure is better.',
  aggregation: 'Choose how to combine results: add them up, average them or take the latest.',
  periodOrder: 'Enter an end date the same as or after the start date.',
  periodOver: 'This period is not over yet. Send the figure once it has ended.',
  beforeGrant: 'Enter a start date on or after the day your grant starts.',
  reportedAlready:
    'You have already reported a figure for some of these dates. Enter other dates, or change that figure if the funder has not accepted it.',
  wholeNumber: 'Enter a whole number.',
  percentage: 'Enter a percentage from 0 to 100, with up to 2 decimal places.',
  decimalPlaces: 'Enter a number with up to 2 decimal places.',
  caption: 'Enter a caption that says what the file shows.',
  note: 'Enter the learning note.',
  indicator: 'Choose an indicator from this framework.',
  outcome: 'Choose an outcome from this framework.',
  programme: 'Choose a programme from the list.',
  application: 'Choose a grant from the list.',
  report: 'Choose one of the progress reports this grant has sent.',
  applicationProgramme: "Choose the grant's own programme, or leave the programme out.",
  project: 'Choose a project from the list.',
  oneSource: 'A figure is from a grant or a project, never both.',
  projectProgramme: 'Leave the programme out for a figure from a project of your own.',
  evidenceFile: 'Choose a file that has finished uploading and is not used anywhere else.',
  question: 'Enter what you need the grantee to check or explain.',
  formIndicator: 'Choose one of the indicators this form asks for.',
  formPeriodEnd: 'Enter an end date that is today or earlier.',
  monthOrder: 'Choose a last month that is the same as the first or after it.',
  monthRange: 'Choose months from the last three years that have finished.',
  countIndicator:
    "Choose one of the indicators in this service's framework that counts things or people.",
  reportedIndicator: 'Choose one of the indicators listed for your grant.',
} as const;

export type ImpactMessage = (typeof impactMessages)[keyof typeof impactMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: ImpactMessage) {
  return inOurWords(message);
}

/** The detail of each problem impact's routes answer: 400 for `page`, 409 for the rest. */
export const impactRefusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  nameTaken: 'Another framework already has this name. Enter a different name.',
  itemTaken:
    'An outcome or indicator here already belongs to another framework. Add it again as a new item.',
  outcomeInUse:
    "This outcome has learning notes, so it can't be removed. Remove those first, or keep the outcome.",
  archived: 'This framework is archived. Make a new framework to change it or record results.',
  indicatorInUse:
    "This indicator has results or targets, so it can't be removed. Remove those first, or keep the indicator.",
  unitFixed:
    "An indicator's unit can't be changed once it has results or targets. Add a new indicator instead.",
  currencyFixed:
    "An indicator of money is in the base currency your organisation had when it was added. That can't be changed here.",
  targetExists:
    'This indicator already has a target for this programme and period. Change that target instead.',
  valueForUnit: "This figure doesn't fit the indicator's unit. Check the unit and enter it again.",
  figureAccepted:
    'This figure has been accepted, so it can no longer change. Contact the funder if something is wrong.',
  grantClosed: 'This grant is closed, so it takes no more figures.',
  noAnswers: 'Nobody answered this question between these dates. Choose other dates.',
  tooManyAnswers:
    'This form had too many responses between these dates to add up at once. Record a shorter period.',
  formRecorded:
    'A result from this form already covers some of these dates. Choose dates after it, or remove that result first.',
  noServiceFramework:
    'This service has no framework to record results for. Choose one in its settings first.',
  tooFewCases:
    'This comes to fewer than five cases, which could point to a person. Record more months together.',
  serviceRecorded:
    'A result from this service already covers some of these months for this indicator. Choose months after it, or remove that result first.',
  evidenceFull: 'A figure takes up to 10 files. Remove one before adding another.',
} as const;

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's messages, in the words of docs/CONTENT-STYLE.md: what is
// wrong and how to fix it. None repeats a submitted value. Validation
// messages are attached with says(), which marks them as written from a
// catalogue, so messageForIssue() shows them on both sides. Refusals are the
// detail of a problem the server answers, and none says anything about a
// case the caller cannot open.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const caseMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  listedOnce: 'List each item once.',
  // Someone supported, and their case.
  givenName: 'Enter their first name, or what they are known as.',
  bornOn: 'Enter their date of birth as a date in the past, or leave it empty.',
  who: 'Choose someone already in Case Management, or enter their name.',
  service: 'Choose a service.',
  priority: 'Choose a priority.',
  source: 'Choose where the referral came from.',
  referredOn: 'Enter the date of the referral.',
  reason: 'Say what help is wanted.',
  email: 'Enter an email address in the correct format, like name@example.com.',
  remindersEmail: 'Enter the email address to send reminders to, or untick reminders.',
  decision: 'Choose what happens to this case.',
  endReason: 'Choose a reason.',
  endOn: 'Enter the date it ended.',
  summary: 'Write a short summary of how it ended.',
  result: 'Choose whether each outcome was reached.',
  // Work on it.
  person: 'Choose a person or a team.',
  goal: 'Enter what they want to change.',
  goalState: 'Choose how the goal stands.',
  action: 'Enter what needs doing.',
  doneBy: 'Choose who will do it.',
  staff: 'Choose which member of the team.',
  otherName: 'Enter who else will do it.',
  dueOn: 'Enter a date.',
  contactKind: 'Choose what kind of contact it was.',
  happenedAt: 'Enter when it happened.',
  inFuture: 'This cannot be in the future.',
  minutes: 'Enter a whole number of minutes from 1 to 1,440.',
  note: 'Write a note.',
  appointmentKind: 'Choose what kind of appointment it is.',
  startsAt: 'Enter when it starts.',
  length: 'Enter a whole number of minutes from 5 to 1,440.',
  flagKind: 'Choose what kind of concern it is.',
  level: 'Choose how serious it is.',
  flagDetail: 'Say what the concern is and what to do about it.',
  flagEnd: 'Say why the concern has ended.',
  documentTitle: 'Enter a name for the document.',
  documentKind: 'Choose what kind of document it is.',
  assessmentForm: 'Choose an assessment.',
  assessedOn: 'Enter the date of the assessment.',
  restrictReason: 'Choose a reason.',
  exemption: 'Choose why a copy is being withheld.',
  confirmErase: 'Tick the box to confirm that you want to erase this.',
  lookUp: 'Enter a reference or a whole name, not both.',
  // Set-up.
  serviceName: 'Enter a name for the service.',
  intakeTeam: 'Choose the team that takes in new cases.',
  waitDays: 'Enter a whole number of days from 1 to 730.',
  contactDays: 'Enter a whole number of days from 1 to 365.',
  reviewDays: 'Enter a whole number of days from 1 to 730.',
  keepMonths: 'Enter a whole number of months from 1 to 1,200.',
  reminderDays: 'Choose from 1 to 7 days before, or no reminders.',
  assessmentName: 'Enter a name for the assessment.',
  label: 'Enter a name for this item.',
  listLength: 'Keep between 1 and 40 items in each list.',
} as const;

export type CaseMessage = (typeof caseMessages)[keyof typeof caseMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: CaseMessage) {
  return inOurWords(message);
}

/** The detail of each problem Case Management's routes answer with 400 or 409. */
export const caseRefusals = {
  erased: 'This case has been erased. Only its dates and service are kept.',
  notOpen: 'This case is not open, so nothing can be added to it.',
  changed: 'Someone changed this while you were working on it. Reload the page and try again.',
  cannotMove: 'This case cannot be moved there from where it is now.',
  needsPerson: 'Put someone on the case before you open it.',
  lastPerson: 'A restricted case needs at least one person or team on it. Add someone else first.',
  alreadyOn: 'They are already on this case.',
  notMember: 'Choose someone who is still a member of your team.',
  noTeam: 'Choose a team that is still in use.',
  teamEmpty: 'The team that takes in new cases has nobody in it. Add someone to it first.',
  serviceGone: 'This service is no longer in use. Choose another.',
  listGone: 'One of your choices is no longer in use. Choose another.',
  nameTaken: 'Another one in use already has this name.',
  notRestricted: 'This case is not restricted.',
  outcomeGone: 'The outcomes for this service have changed. Reload the page and try again.',
  assessmentFinished: 'This assessment is finished, so it cannot be changed. Start a new one.',
  noVersion: 'This assessment has not been published yet.',
  noDraft: 'There is no draft to publish. Change the questions first.',
  fileNotReady: 'The file has not finished its virus check. Try again in a moment.',
  takenIn: 'This response has already been taken in.',
  copyDecided: 'Someone has already dealt with this copy.',
  copyWaiting:
    'This person has asked for a copy of a case. Release it or withhold it first, then erase them.',
  onHold:
    'This person is under a legal hold, so nothing about them can be erased until it is lifted. Ask whoever looks after Data Protection.',
  notAllYours: 'This person has another case that you are not on, so you cannot erase them.',
  notHandedOn: 'This case could not be given to them. Reload the page and try again.',
  formNoAccess:
    'Only the team that takes in new cases for this service can add a referral from its form.',
  tooEarly: 'This date is before the last step on the case. Choose a later one.',
  tooLate: 'This date is in the future. Choose today or earlier.',
  notYet: 'This appointment has not started yet.',
  reasonNeeded: 'Choose why it is being turned down.',
  allOutcomes: 'Say whether each outcome was reached, then close the case.',
  keepItems: 'An item already in use cannot be removed. Put it away instead.',
  teamNeeded: 'Choose a team that is still in use to take in new cases.',
  frameworkGone: 'These outcomes are no longer in use. Choose others.',
  formGone: 'This form is no longer in use. Choose another.',
  questionGone: 'One of the questions is no longer on the form. Choose again.',
  noFiles: 'An assessment cannot ask for a file. Add it to the documents on the case instead.',
  wrongAnswers: 'Some answers need another look. Check them and save again.',
} as const;

export type CaseRefusal = (typeof caseRefusals)[keyof typeof caseRefusals];

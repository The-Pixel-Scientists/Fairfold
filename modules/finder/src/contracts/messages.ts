// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's message catalogue (architecture rule 13), shared by the console
// and the server.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const finderMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  choice: 'Choose one from the list.',
  website: 'Enter a full web address, such as https://www.example.org.',
  amount: 'Enter an amount, such as 5,000 or 5,000.50.',
  amountAsked: 'Enter an amount above 0.',
  days: 'Enter a whole number of days from 1 to 180.',
  remindAgain: 'Enter fewer days than the first email, or leave it empty.',
  signOffOver: 'Enter the amount above which a bid must be signed off.',
  words: 'Keep each word or phrase to 60 characters, with a letter or number in it.',
  nameTaken: 'There is already one with this name.',
  name: 'Enter a name.',
  stageInUse: 'What a stage means cannot change while bids are in it. Move them first.',
  stageLast: 'Keep at least one stage of each kind.',
  question: 'Enter a question.',
  weight: 'Choose how much it counts.',
  funderTaken: 'You already have this funder.',
  funder: 'Choose a funder from the list.',
  owner: 'Choose somebody from the list.',
  organisation: 'Choose an organisation from the results.',
  givenName: 'Enter a first name.',
  familyName: 'Enter a last name.',
  email: 'Enter an email address, such as name@example.org.',
  personTaken:
    'Somebody with that email address is already on record. Ask a colleague who can edit people and organisations to check.',
  contactTaken: 'This person is already listed for this funder.',
  role: 'Enter what they do there.',
  amounts: 'Enter a largest amount that is not below the smallest.',
  closes: 'Enter a closing date that is not before it opens.',
  decides: 'Enter a decision date that is not before it closes.',
  fitAnswers: 'Answer the questions as they are now. Somebody has changed them since you started.',
  person: 'Choose somebody, or add somebody new.',
  fitQuestionsFull: 'You have 40 fit questions. Stop asking one first.',
  fitNone: 'Add a fit question in settings first.',
  answerTitle: 'Enter a title for this answer.',
  answerBody: 'Enter the answer.',
  bidTitle: 'Enter a title for this bid.',
  fund: 'Choose a fund this funder runs.',
  stage: 'Choose a stage.',
  projectDates: 'Enter an end date that is not before the start.',
  bidFixed: 'This bid has been sent, so what it asked for does not change. Move it back first.',
  bidNotOver: 'This bid is still open. Move it to the stage it ended in first.',
  sentOn: 'Enter the day it was sent, which cannot be in the future.',
  decidedOn: 'Enter the day you heard, which cannot be in the future or before it was sent.',
  awarded: 'Enter how much was awarded.',
  awardedNothing:
    'Enter more than nothing. If the funder gave nothing, move the bid to a stage for bids that were lost.',
  noAmount: 'Say how much this bid asks for first.',
  needsSignOff: 'This bid must be signed off as it stands before it is sent.',
  signOffWaiting: 'This bid is already waiting to be signed off.',
  signOffDone: 'This bid is signed off as it stands.',
  signOffNone: 'Nothing on this bid is waiting to be signed off.',
  signOffLocked: 'This bid is waiting to be signed off. Take the request back to change it.',
  limit: 'Enter a whole number from 1 to 100,000.',
  readyEmpty: 'Write an answer before you mark it ready.',
  questionsFull: 'A bid can have 100 questions.',
  budgetFull: 'A budget can have 200 lines.',
  what: 'Say what this is for.',
  year: 'Enter a year from 1 to 10.',
  note: 'Enter a note.',
  file: 'Choose a file you have just added.',
  fileWhat: 'Say what this file is.',
  reportName: 'Enter a name for this report.',
  reportOnlyWon: 'Only a bid you won has reports to send.',
  reportSent: 'Enter the day it was sent, which cannot be in the future.',
  years: 'Choose a last year that is not before the first.',
} as const;

export type FinderMessage = (typeof finderMessages)[keyof typeof finderMessages];

/** Attaches a catalogue message to a check, so both sides show it. */
export const says = (message: FinderMessage) => inOurWords(message);

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// passport's messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const passportMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  name: "Enter the organisation's name.",
  email: 'Enter an email address, such as office@example.org.',
  website: 'Enter a web address that starts with https:// or http://.',
  country: 'Choose a country.',
  founded: 'Enter a day that is not in the future.',
  detailLabel: 'Enter what this detail is, such as Social media.',
  person: 'Choose a person from the list, or add someone new.',
  personOrNew: 'Choose a person or enter a new one, not both.',
  givenName: 'Enter their first name.',
  familyName: 'Enter their last name.',
  role: 'Enter what they do, such as Treasurer.',
  term: 'Enter an end date on or after the start date.',
  yearEnd: 'Enter the last day of the financial year.',
  money: 'Enter an amount of 0 or more.',
  reserves: 'Enter an amount, or leave it empty.',
  count: 'Enter a whole number of 0 or more, or leave it empty.',
  checked: 'Choose how the accounts were checked.',
  document: 'Choose one of your documents, or leave it empty.',
  accountName: 'Enter the name on the account.',
  bankName: 'Enter the name of the bank.',
  lastFour: 'Enter only the last 4 digits of the account number.',
  kindName: 'Enter a name for this kind of document.',
  kind: 'Choose what kind of document this is.',
  title: 'Enter a title for the document.',
  file: 'Add a file.',
  dates: 'Enter an end date on or after the date it was approved.',
  lasts: 'Enter a whole number of months from 1 to 120, or leave it empty.',
  remind: 'Enter a whole number of days from 1 to 365.',
  organisation: 'Choose an organisation from the list.',
  purpose: 'Enter what the profile is for, such as the name of the fund.',
  asked: 'Ask for at least one section or document.',
  askedName: 'Enter the name of the document.',
  sections: 'List each section once.',
  notAsked: 'Choose only from the sections the funder asked for.',
  closes: 'Choose a day from today to a year from now, or leave it empty.',
  code: 'Enter the code the funder gave you. It is 20 letters and numbers.',
  templateName: 'Enter a name for this set of questions.',
  reason: 'Enter a reason of no more than 500 characters.',
  status: 'Choose a status from the list.',
} as const;

export type PassportMessage = (typeof passportMessages)[keyof typeof passportMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: PassportMessage) {
  return inOurWords(message);
}

/** The detail of each problem passport's routes answer: 400 for `page`, 409 for the rest. */
export const passportRefusals = {
  page: 'This page of results is no longer available. Start again from the first page.',
  started: 'Your organisation already has a profile. Reload the page to see it.',
  alreadyListed: 'This person is already in the profile.',
  mainContact: 'Somebody else is the main contact. Change theirs first.',
  personGone: 'This person has been merged into another record or erased. Choose someone else.',
  sameEmail:
    'Somebody with this email address is already on record. Search for them and choose them instead.',
  tooMany: 'You have reached the most a profile holds here. Remove one you no longer need first.',
  detailTaken: 'There is already a detail with this name.',
  yearTaken: 'There are already figures for a year that ends on this day.',
  yearFuture: 'A financial year must have ended before you add its figures.',
  kindTaken: 'There is already a kind of document with this name.',
  kindArchived: 'This kind of document is no longer in use. Choose another.',
  documentArchived: 'This document is no longer in use. Bring it back first.',
  fileNotReady:
    'This file has not finished its virus check, or is already used somewhere else. Add it again.',
  codeWrong:
    'We could not find an open request with this code. Check it, or ask the funder for a new one.',
  notStarted: "Start your organisation's profile first. The code still works.",
  codeSelf: 'This code was made by your own organisation. It is for another one to use.',
  decided: 'This request has already been answered.',
  requestClosed: 'The funder has closed this request, or its last day has passed.',
  stopped: 'You have stopped sharing with this funder. Allow them again first.',
  shareMoved:
    'What goes has changed since you opened this page. Reload it and check what they will get before you approve.',
  nothingChosen: 'Choose at least one section or document to share.',
  neededMissing:
    'Choose a document for each one the funder needs, or answer that you do not have it.',
  filesNotReady: 'One of these files is not ready to share. Add it to your profile again.',
  otherApplication: 'This application is not from the organisation you chose.',
  requestOpen: 'There is already an open request to this organisation for this purpose.',
  requestDone: 'This request has been answered or closed, so it can no longer change.',
  notAllowed:
    'This organisation is not taking new requests from you through Fairfold. Contact them directly.',
  templateTaken: 'There is already a set of questions with this name.',
  notOffered: 'This funder does not take a Fairfold profile with this application.',
  alreadyOpened: 'Your organisation already has this request in its workspace. Answer it there.',
} as const;

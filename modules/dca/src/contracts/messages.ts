// SPDX-License-Identifier: AGPL-3.0-or-later
//
// dca's messages, in the words of docs/CONTENT-STYLE.md: what is wrong and
// how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const dcaMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  searchTooLong: 'Search with 100 characters or fewer.',
  wordLabel: 'Enter a name.',
  wordKey: 'An entry keeps the key it was made with.',
  wordOnce: 'Each entry in a list needs its own name.',
  wordKept: 'An entry that has been saved can be archived, but not removed.',
  wordOpen: 'Keep at least one entry in this list that is not archived.',
  wordLimit: 'Have up to 40 entries in a list.',
  ruleFrom: 'Start the first rule at 0, and each later rule at a higher amount.',
  ruleQuotes: 'Enter a whole number of quotes from 0 to 20.',
  ruleLimit: 'Have from 1 to 10 buying rules.',
  warnDays: 'Enter a whole number of days from 1 to 365.',
  programmes: 'Choose programmes and charitable activities from the lists.',
  reference:
    'Enter a reference of up to 60 letters, numbers, spaces and . / _ : # - that starts with a letter or number.',
  projectName: 'Enter a name for the project.',
  kind: 'Choose a kind of project from the list.',
  stage: 'Choose a stage from the list.',
  activity: 'Choose a charitable activity from the list, or leave it empty.',
  lead: 'Choose someone who can use Activities.',
  startsOn: 'Enter a first day, or leave it empty.',
  endsOn: 'Enter a last day that is on or after the first day, or leave it empty.',
  currency: 'Choose a currency your organisation uses.',
  frameworks: 'Choose up to 10 frameworks from the list.',
  milestoneName: 'Enter a name for the milestone.',
  milestoneDue: 'Enter the day it is due.',
  milestoneDone: 'Enter the day it was reached, which cannot be after today.',
  member: 'Choose a member of staff from the list.',
  role: 'Choose a role from the list.',
  partner: 'Choose an organisation or a person from the search results.',
  category: 'Choose a cost category from the list.',
  amount: 'Enter an amount above zero, up to 1,000,000,000.',
  budgetLimit: 'Have up to 200 budget lines.',
  costDescription: 'Say what the cost was for.',
  costDate: 'Enter the day it was spent, which cannot be after today.',
  costBeforeStart:
    'That is before the project starts. Enter a later day, or change when the project starts.',
  purchaseTitle: 'Say what you need to buy.',
  estimate: 'Enter what you expect it to cost.',
  neededBy: 'Enter the day it is needed, or leave it empty.',
  cancelReason: 'Say why it is no longer wanted.',
  supplier: 'Choose a supplier from the search results.',
  quoteDate: 'Enter the day the quote came in, which cannot be after today.',
  quoteUntil: 'Enter a last day the quote holds, on or after the day it came in.',
  quote: 'Choose one of the quotes on this purchase.',
  approvalReason: 'Say why this is the right supplier.',
  warnReason: 'Say why you are going ahead.',
  rejection: 'Choose a reason.',
  contractTitle: 'Enter a title for the contract.',
  contractValue: 'Enter what the contract is worth in all.',
  signedOn: 'Enter the day it was signed, or leave it empty.',
  contractStart: 'Enter the first day of the contract.',
  contractEnd: 'Enter a last day that is on or after the first day.',
  noticeDays: 'Enter a whole number of days from 0 to 730, or leave it empty.',
  endedOn: 'Enter the day the contract ended, from its first day to today.',
  paymentDue: 'Enter the day the payment is due.',
  paidOn: 'Enter the day it was paid, which cannot be after today.',
  documentTitle: 'Enter a title for the document.',
  document: 'Upload the file again.',
  supportKind: 'Choose a kind of support from the list.',
  supportDate: 'Enter the day it was given, which cannot be after today.',
  supportNote: 'Say what you did for them.',
  grantee: 'Choose who you helped from the search results.',
  grant: 'Choose one of their grants, or leave it empty.',
  project: 'Choose a project from the list, or leave it empty.',
  minutes: 'Enter a whole number of minutes from 1 to 100,000, or leave it empty.',
  sharedName: 'Enter a name for the cost, such as Finance and payroll.',
  sharedBasis: 'Choose how to share the cost between your charitable activities.',
  year: 'Choose a financial year from the list.',
} as const;

export type DcaMessage = (typeof dcaMessages)[keyof typeof dcaMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: DcaMessage) {
  return inOurWords(message);
}

/** The detail of each problem dca's routes answer with 400 or 409. */
export const dcaRefusals = {
  erased:
    'They were erased, so nothing more is written about them. Clear what you wrote and try again.',
  referenceTaken: 'Another project already has this reference. Enter a different one.',
  contractReferenceTaken: 'Another contract already has this reference. Enter a different one.',
  sharedTaken: 'This year already has a shared cost with that name. Change that one instead.',
  projectClosed: 'This project is closed, so nothing about it changes. Open it again first.',
  projectUnfinished:
    'End its contracts and settle any purchase waiting for approval, then close the project.',
  onceMember: 'They already have that role on this project.',
  oncePartner: 'They are already on this project in that role.',
  costVoided: 'This cost has already been taken out.',
  purchaseSettled:
    'This purchase is waiting for approval or already approved, so its details and quotes stay as they are.',
  purchaseCancelled: 'This purchase was cancelled, so it does not change.',
  approvalSettled: 'This has already been settled.',
  quoteLimit: 'A purchase can have up to 50 quotes.',
  quoteAsked: 'This quote was put forward for approval, so it stays on the record.',
  supplierPaid:
    'A payment to this supplier has been asked for or made, so the contract keeps its supplier. End it and record another.',
  noApprovalNeeded: 'Your buying rules do not ask for approval at this amount.',
  warned: 'A check found something. Say why you are going ahead to save it.',
  purchaseContracted: 'This purchase already has a contract.',
  contractEnded: 'This contract has ended, so nothing about it changes.',
  paymentsOver: 'The payments come to more than the contract is worth. Raise its value first.',
  paymentNotPlanned: 'Only a payment that is still planned can be changed, asked for or taken out.',
  paymentsOff: 'Payments is not switched on, so record when it was paid here instead.',
  paymentInRun:
    'This payment is already in a payment run. Take it out of the run in Payments first.',
  paymentPaid: 'Payments has already paid this.',
  noRate: 'There is no exchange rate for this currency yet. Add one under Settings, Currencies.',
  documentUsed: 'This file is already kept with another record. Upload it again.',
} as const;

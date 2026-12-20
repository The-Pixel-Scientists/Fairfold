// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value, least of all an account
// number. Validation messages are attached with says(), which marks them as
// written from a catalogue, so messageForIssue() shows them on both sides.
// Refusals are the detail of a problem the server answers.

import { catalogueParams } from '@pixel-scientists/domain/platform';

export const financeMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  accountName: 'Enter the name on the account.',
  sortCode: 'Enter a sort code of 6 digits, like 12-34-56.',
  accountNumber: 'Enter an account number of 8 digits. Add zeros at the start of a shorter one.',
  rollNumber: 'Enter a roll number of up to 18 letters and numbers, or leave it empty.',
  iban: 'Enter an IBAN, like DE89 3704 0044 0532 0130 00. Check each character: the check digits do not match.',
  bic: 'Enter a BIC (SWIFT code) of 8 or 11 letters and numbers, like DEUTDEFF or DEUTDEFF500.',
  country: 'Choose the country the bank is in.',
  internationalAccount:
    'Enter an account number of 4 to 34 letters and numbers. Leave out any spaces or dashes you are unsure of.',
  bankCode:
    'Enter a bank code of up to 15 letters and numbers, such as a routing number or IFSC, or leave it empty.',
  method: 'Choose how you checked these details with the payee.',
  closeReason: 'Choose why these details should not be used.',
  rejectionReason: 'Choose why you are rejecting this.',
  paidOn: 'Enter the date the bank made the payments, today or earlier.',
  dueBy: 'Enter a date like 31 3 2027.',
  returnedOn: 'Enter the date the money came back, today or earlier.',
  returnReason: 'Choose why the bank sent the payment back.',
  returnNote: 'Keep the note to 500 characters or fewer.',
  requests: 'Choose from 1 to 500 payments.',
  reference:
    'Enter a reference of up to 60 letters, numbers, spaces and . / _ : # -, starting with a letter or number.',
  ledgerColumns: 'Choose from 1 to 16 columns, each once.',
  ledgerDates: 'Enter a start date on or before the end date, no more than 5 years apart.',
} as const;

export type FinanceMessage = (typeof financeMessages)[keyof typeof financeMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: FinanceMessage) {
  return { error: message, params: catalogueParams };
}

/** The detail of each problem Payments' routes answer, all 409. */
export const financeRefusals = {
  notSetUp:
    'This server is not set up to keep bank details yet. Ask whoever runs it to set the bank details key.',
  changeWaiting:
    'This payee already has a change to its bank details waiting. Approve, reject or withdraw that first.',
  notWaiting:
    'These bank details are no longer waiting for a decision. Reload to see where they stand.',
  ownChange: 'You entered these details, so someone else must check and approve them.',
  notYours: 'Only the person who entered these details can withdraw them while they wait.',
  coolingOffOver:
    'These bank details are already in use, so they cannot be stopped. Enter the correct details as a new change.',
  notStoppable: 'Only approved details that are not yet in use can be stopped.',
  detailsDeleted: 'These bank details have been deleted, so there is nothing to show.',
  payeeErased: 'This record has been erased, so it cannot be paid.',
  requestInRun: 'This payment is in a payment run. Cancel the run or take it out first.',
  requestClosed: 'This payment has already been paid or cancelled.',
  nothingToPay:
    'No waiting payment can be paid yet. Each payee needs approved bank details that are past their waiting period.',
  runNotDraft: 'This payment run has already been sent for approval.',
  runNotYours: 'Only the person who made this payment run can send it for approval.',
  runWaitingNotYours:
    'Only the person who made this payment run can cancel it while it waits for approval. An approver can reject it instead.',
  runNotSubmitted: 'This payment run is not waiting for approval or release.',
  runApprovalNeeded: 'This payment run has not been approved yet.',
  runBankDetailsChanged:
    "A payee's bank details changed after this run was made. Cancel the run and make a new one.",
  runApproverEnteredDetails:
    'Someone who approved this run also entered bank details it pays. Cancel it, and have other people approve a new run.',
  runApproversNotIndependent:
    "Everyone who approved this run also approved a payee's new bank details. At least one approver must be someone else. Cancel it and make a new run.",
  runNotReleased: 'Release the payment file before you record that the bank has paid.',
  runClosed: 'This payment run is already paid or cancelled.',
  paidOnRange:
    'Enter the date the bank paid: on or after the day the file was released, and not in the future.',
  referenceChanged: 'Someone else changed this reference just now. Reload to see it.',
  page: 'That page of the list is no longer there. Go back to the first page.',
  notPaid: 'Only a payment the bank has paid can come back. Reload to see where it stands.',
  returnedBeforePaid:
    'Enter the date the money came back: on or after the day it was paid, and not in the future.',
  notReturned:
    'This payment is not marked as come back from the bank. Reload to see where it stands.',
  paidAgainInRun:
    'The payment made again is already in a payment run, so the return stands. Cancel that run first if the return was a mistake.',
  paidAgain: 'The payment made again has been paid, so the return stands.',
} as const;

export type FinanceRefusal = keyof typeof financeRefusals;

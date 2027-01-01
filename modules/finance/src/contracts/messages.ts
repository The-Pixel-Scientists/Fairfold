// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' messages, in the words of docs/CONTENT-STYLE.md: what is wrong
// and how to fix it. None repeats a submitted value, least of all an account
// number. Validation messages are attached with says(), which marks them as
// written from a catalogue, so messageForIssue() shows them on both sides.
// Refusals are the detail of a problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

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
  hiddenCharactersText: 'Remove hidden characters.',
  searchTooLong: 'Search with 100 characters or fewer.',
  owedPayer: 'Choose who owes the money from the search results.',
  owedKind: 'Choose what kind of money this is from the list.',
  owedAmount: 'Enter the amount owed, more than nothing.',
  owedCurrency: 'Choose one of your currencies.',
  owedReason: 'Say why this is owed, in 2,000 characters or fewer.',
  owedAgreedOn: 'Enter the date it was agreed, today or earlier.',
  owedReference:
    'Enter a reference of up to 60 letters, numbers, spaces and . / _ : # -, starting with a letter or number.',
  owedReferenceTaken: 'Other money owed already has this reference. Choose another.',
  owedGrant: 'Choose one of the grants of whoever owes this, or leave it empty.',
  owedGrantUnpaid: 'More cannot come back on a grant than was paid. Check the amount.',
  owedGrantRepaid:
    'More cannot come back on a grant than was paid. If this money is recorded on the grant already, void it there first, then record it here. It then counts in both places.',
  owedGrantOwed:
    'This is more than was paid on the grant, less what has come back and what is already recorded as owed for it. Check the amount, and the records there already.',
  owedDueOn: 'Enter a date it is due.',
  owedDueAmount: 'Enter how much is due on this date.',
  owedDates: 'Add from 1 to 120 dates, each once.',
  owedTotal: 'The amounts due must add up to what is owed.',
  owedPlanReason: 'Say why the dates have changed, in 1,000 characters or fewer.',
  owedReceivedOn: 'Enter the date the money came in, today or earlier.',
  owedReceived: 'Enter how much came in.',
  owedOver: 'This is more than is still owed. Check the amount.',
  owedNote: 'Keep the note to 1,000 characters or fewer.',
  owedCloseReason: 'Say why, in 2,000 characters or fewer.',
  owedWay: 'Choose how you got in touch.',
  owedChasedOn: 'Enter the date you got in touch, today or earlier.',
  owedChaseNote: 'Say what was said or sent, in 5,000 characters or fewer.',
  owedPerson: 'Choose who to write to.',
  owedSubject: 'Enter a subject of up to 200 characters.',
  owedBody: 'Write the message, in 5,000 characters or fewer.',
  owedKindLabel: 'Enter a name for this kind of money, up to 60 characters.',
  owedKindKey: 'A kind keeps the key it was made with.',
  owedKindOnce: 'Each kind of money needs its own name.',
  owedKindKept: 'A kind that has been saved can be archived, but not removed.',
  owedKindOpen: 'Keep at least one kind that is not archived.',
  owedKindLimit: 'Have up to 30 kinds of money owed.',
  owedAbout: 'Keep this to 500 characters or fewer.',
  owedTemplateName: 'Enter a name for this reminder, up to 80 characters.',
  owedTemplateOnce: 'Each reminder needs its own name.',
  owedTemplateLimit: 'Have from 1 to 20 reminders.',
  owedChaseDays: 'Enter a whole number of days from 1 to 365.',
  accountsPackage: 'Choose your accounts package from the list.',
  accountsName: 'Enter the client ID your accounts package gave you.',
  accountsSecret: 'Enter the client secret your accounts package gave you.',
  accountsSignInAs:
    'Enter the user and company as user@company, with |entity after it if you use entities.',
  accountsReturn: 'That sign-in did not come back whole. Start it again.',
  accountsJournal: 'Choose a journal from the list.',
  accountsStart: 'Enter the date to start from.',
  accountsSends: 'Choose what to send from the list.',
  accountsAs: 'Choose from the list.',
  accountsCode: 'Choose an account from the list.',
  accountsCategory: 'Choose a category from the list.',
  accountsCategories: 'Choose a different category for funds and for programmes.',
  accountsOption: 'Choose an option from the list.',
  accountsSubject: 'Choose a programme, a fund or a kind of money owed that is on the list.',
  accountsRecords: 'Choose from 1 to 200 records.',
  accountsDonors:
    'Enter the name your accounts show gifts from, such as Donations, in 200 characters or fewer.',
  accountsReason: 'Say why this is left out, in 1,000 characters or fewer.',
  fileStart: 'Choose what you import the file into.',
  fileRecords: 'Choose from 1 to 500 records.',
  fileUpTo: 'Enter the last date to include.',
  fileHolds: 'Choose what the column holds from the list.',
  fileWords: 'Use fewer characters.',
  fileMost: 'Enter a whole number from 1 to 300, or leave it empty.',
  fileCut:
    'Leave this empty: an amount, a date, a code or a name that is cut short would be a wrong one.',
  fileSide: 'Enter the word, in 20 characters or fewer.',
  fileSides: 'Use a different word for a debit and for a credit.',
  fileColumns:
    'Have a column for the account and for the amount: a debit and a credit, one amount with a sign, or an amount and its side. Have 40 columns at most.',
  fileCodes: 'Enter from 1 to 3,000 codes.',
  fileBanks: 'Enter 100 bank accounts at most.',
  fileCodeName: 'Enter a name for each code, in 200 characters or fewer.',
  fileCodeTwice: 'This code is on the list twice.',
  fileCategories: 'Have six categories at most.',
  fileCategoryName: 'Enter a name for the category, in 100 characters or fewer.',
  fileCategoryTwice: 'Another category has this name.',
  bankDays: 'Choose a first day on or before the last, and no more than 500 days apart.',
  bankLeftOn: 'Enter the day the money left the bank, today or earlier.',
  bankAmount: 'Enter the amount that left the bank, more than nothing.',
  bankMatches: 'Choose from 1 to 200 bank lines, for 1,000 payments at most.',
  bankTwice: 'Match each payment to one bank line.',
} as const;

export type FinanceMessage = (typeof financeMessages)[keyof typeof financeMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: FinanceMessage) {
  return inOurWords(message);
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
  notStoppable:
    'These bank details are not in use and not waiting to be, so there is nothing to stop. Reload to see where they stand.',
  detailsDeleted: 'These bank details have been deleted, so there is nothing to show.',
  payeeErased: 'This record has been erased, so it cannot be paid.',
  requestInRun: 'This payment is in a payment run. Cancel the run or take it out first.',
  requestClosed: 'This payment has already been paid or cancelled.',
  nothingToPay:
    'No waiting payment can be paid yet. Each payee needs approved bank details that are past their waiting period.',
  runNotDraft: 'This payment run has already been sent for approval.',
  runLastPayment: 'This is the only payment in the run. Cancel the run instead.',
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
  askedAgain:
    'This payment has been asked for again since it came back, so the return stands. Cancel the new request first if the return was a mistake.',
  paidAgain: 'The payment made again has been paid, so the return stands.',
  owedClosed: 'This is closed. Open it again before you change it.',
  owedNotClosed: 'This is already open.',
  owedSettled: 'All of this has come in, so there is nothing left to do.',
  owedReceivedKept:
    'Money has already come in for this, so it cannot be cancelled. Write off what is left instead.',
  owedReceiptVoided: 'This has already been taken back out. Reload to see it.',
  owedWriteOffWaiting:
    'Writing off what is left is waiting for approval. Withdraw that before you do this.',
  owedWriteOffAsked:
    'A write-off has been asked for on this, so one person cannot cancel it. Ask for the write-off again and say it was not owed. Someone else can then approve it.',
  owedAgain:
    'The same money is recorded as owed on this grant again, so this cannot be opened as well. Cancel the other record first.',
  owedWriteOffSettled: 'This write-off has already been decided. Reload to see it.',
  owedPayerErased: 'This record has been erased, so nothing can be recorded for it.',
  owedNoEmail: 'There is no one to email for this. Add a contact to their record first.',
  accountsNotSetUp:
    'This server is not set up to keep the credentials of your accounts package yet. Ask whoever runs it to set the connections key.',
  accountsLinked: 'You are already linked to an accounts package. End that link first.',
  accountsNoLink: 'There is no link to an accounts package. Set one up first.',
  accountsStopped:
    'The link has stopped, so nothing can be sent. Put the problem right, then try again.',
  accountsNotRefreshed:
    'Your accounts have not been read yet. Wait a moment, then reload the page.',
  accountsNoSignIn: 'This accounts package needs no sign-in of its own.',
  accountsNotSignedIn: 'Sign in to your accounts package first.',
  accountsSignInOld:
    'That sign-in was used already, took too long, or was begun by someone else. If your accounts page asks you to sign in, start it again there.',
  accountsOtherCompany:
    'That is a different company from the one this link is for. Use the same one, or end this link and set up another.',
  accountsNotFailed: 'Only a record that was refused can be tried again. Reload to see it.',
  accountsGone:
    'What this was for has been taken back in Fairfold, so there is nothing to send. Put it back on the list to clear it.',
  accountsAwardFirst:
    'This is a change to an award that is itself back on the list. Put this back on the list too, and they are sent as one.',
  accountsIsFile:
    'You import a file into your accounts package, so nothing is sent to it. Make a file instead.',
  accountsNotFile: 'Your accounts package is linked, so there is no file to make.',
  accountsNoCodes: 'Enter your account codes first.',
  accountsFileEmpty: 'Nothing is ready to put in a file. Look again at what is held.',
  accountsFileNotMade: 'This file has been marked as imported or taken back. Reload to see it.',
  accountsFileNotImported: 'This file is not marked as imported. Reload to see it.',
  accountsNotDifferent: 'Fairfold and your accounts already agree on this. Reload to see it.',
  bankNotPaid:
    'One of these payments is not recorded as paid. Record its payment run as paid first, then match it.',
  bankMatched:
    'One of these payments was matched to a bank line just now, so nothing was matched. Choose the file again to see what is left.',
  bankAmountDiffers:
    'The amount on a bank line is not what its payments come to, so nothing was matched. Say that you have checked the difference, or choose other payments.',
  bankFarApart:
    'A bank line is dated more than ten days from the day its payment was recorded as paid, so nothing was matched. Say that you have checked the days, or choose another payment.',
  bankLeftLater: 'A bank line is dated after today. Check the dates in the file.',
  accountsNotLeftOut: 'Only a record that was left out can be put back. Reload to see it.',
} as const;

export type FinanceRefusal = keyof typeof financeRefusals;

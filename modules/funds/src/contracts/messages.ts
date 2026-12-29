// SPDX-License-Identifier: AGPL-3.0-or-later
//
// funds' messages, in the words of docs/CONTENT-STYLE.md: what is wrong and
// how to fix it. None repeats a submitted value. Validation messages are
// attached with says(), which marks them as written from a catalogue, so
// messageForIssue() shows them on both sides. Refusals are the detail of a
// problem the server answers.

import { inOurWords } from '@pixel-scientists/domain/platform';

export const fundsMessages = {
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  hiddenCharactersText: 'Remove hidden characters.',
  searchTooLong: 'Search with 100 characters or fewer.',
  typeLabel: 'Enter a name for this type of fund.',
  typeKey: 'A type keeps the key it was made with.',
  typeOnce: 'Each type of fund needs its own name.',
  typeKept: 'A type that has been saved can be archived, but not removed.',
  typeOpen: 'Keep at least one type of fund that is not archived.',
  typeLimit: 'Have up to 30 types of fund.',
  treatment: 'Choose whether this type is unrestricted, designated, restricted or endowment.',
  warnDays: 'Enter a whole number of days from 1 to 730.',
  periodName: 'Enter a name for the period, such as 2027 to 2028.',
  periodStart: 'Enter the first day of the period.',
  periodEnd: 'Enter a last day that is on or after the first day.',
  fundName: 'Enter a name for the fund.',
  fundCode:
    'Enter a code of up to 60 letters, numbers, spaces and . / _ : # - that starts with a letter or number, or leave it empty.',
  fundType: 'Choose a type of fund from the list.',
  donor: 'Choose a donor from the search results, or leave it empty.',
  uses: 'Choose at least one thing this fund may pay for.',
  programmes: 'Choose programmes from the list.',
  spendBy: 'Enter a last day to spend that is on or after the first day.',
  budgetAmount: 'Enter an amount from 0 to 1,000,000,000.',
  figureAmount: 'Enter an amount from 0 to 1,000,000,000.',
  figureOverdrawn: 'Enter how much the fund is overspent by.',
  figureDay: 'Enter a day that is not in the future.',
  incomeFund: 'Choose a fund that is open, or none.',
  amount: 'Enter an amount above zero, up to 1,000,000,000.',
  fund: 'Choose a fund that is open and in the same currency.',
  fundOnce: 'Choose each fund once.',
  fundLimit: 'Split across up to 20 funds.',
  period: 'Choose a period that is open.',
  reason: 'Say why you are going ahead.',
  moveReason: 'Say why the money should move.',
  moveSame: 'Choose a different fund or period to move the money to.',
  rejection: 'Choose a reason.',
} as const;

export type FundsMessage = (typeof fundsMessages)[keyof typeof fundsMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: FundsMessage) {
  return inOurWords(message);
}

/** The detail of each problem funds' routes answer with 400 or 409. */
export const fundsRefusals = {
  nameTaken: 'Another open fund already has this name. Enter a different name.',
  codeTaken: 'Another fund already has this code. Enter a different code.',
  periodNameTaken: 'Another period already has this name. Enter a different name.',
  periodOverlap: 'These dates overlap another period. Two periods never share a day.',
  periodClosed:
    'This period is closed, so its dates and budgets do not change. Open it again first.',
  fundClosed: 'This fund is closed, so nothing about it changes. Open it again first.',
  currencyFixed:
    'This fund already has a budget or something drawing on it, so its currency does not change.',
  moveWaiting:
    'A move of money to or from this fund is waiting for approval. Settle or withdraw it first.',
  overAward: 'The funds add up to more than it is worth. Lower one of the amounts.',
  notPayment: 'The funds must add up to exactly what this payment is for.',
  warned: 'This breaks something the fund is limited to. Say why you are going ahead to save it.',
  budgetMissing: 'The fund you are moving money from has no budget in that period.',
  budgetShort: 'The budget you are moving money from is smaller than the move.',
  moveSettled: 'This move has already been settled.',
  figureTaken:
    'This fund already has a figure for that day. Take it out first, or enter another day.',
  figureRemoved: 'This figure has already been taken out.',
  incomeFund:
    'Income with no fund of its own goes to this fund. Choose another one for it under Types and periods first.',
} as const;

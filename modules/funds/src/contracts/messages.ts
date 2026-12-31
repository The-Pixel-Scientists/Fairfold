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
  figureLeftOut: 'Choose entries from the list, each once.',
  entryKind: 'Choose what this entry is.',
  entryNote: 'Say what this charge is for.',
  entryToFund: 'Only a charge is paid to another fund.',
  entryRelease:
    'The fund did not have this much capital to release. Enter a smaller amount, or record what added to its capital first.',
  entryKeep:
    'The fund did not have this much to spend. Enter a smaller amount, or record what came in first.',
  dayRange: 'Enter a day between 2000 and 2100.',
  entryDay: 'Enter a day that is not in the future.',
  capital: 'This fund keeps no capital. Change the fund first if it should.',
  giftsToCapital: 'Gifts can go to the capital only in a fund that keeps some.',
  giftsFrom: 'Enter the first day the change covers, or choose every gift the fund has had.',
  giftsSince: 'Enter the first day.',
  chargeName: 'Enter a name for the charge, such as Administration.',
  chargeBasis: 'Choose what the charge is worked out from.',
  chargeRate: 'Enter a share from 0.01% to 100%, with up to two decimal places.',
  chargeMeasured: 'Choose which day the share is taken of.',
  chargeEvery: 'Choose how often it is charged.',
  chargeAgain: 'This fund was charged this before. Start after the last day it was charged for.',
  chargeStart: 'Enter a first day from the 1st to the 28th of a month.',
  chargeRule: 'Choose a charge from the list, in the same currency as the fund.',
  chargeEnds: 'Choose the last day of a charge from the list.',
  chargeSome: 'Choose at least one charge, each once.',
  chargeLimit: 'Take up to 200 charges at once.',
  chargeOn: 'Enter a day that is not in the future, on or after the last day being charged for.',
  chargeNote: 'Say why the amount is not what was worked out.',
  donorAnswer: 'Choose what the donor said.',
  donorFund: 'Choose an open fund that has a donor.',
  statementTo: 'Enter a last day that is on or after the first day.',
  statementPast: 'Enter a last day that is not in the future.',
  incomeFund: 'Choose a fund that is open, or none.',
  incomeFundCapital: 'Choose a fund whose gifts have never gone to its capital, or none.',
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
  moveWorse:
    'Money has been promised from this budget since the move was asked for, so the move would now leave it short. Reload the page to see today’s figures, then confirm that you still approve it.',
  yearClosed:
    'This would change what a fund spent in a period that is closed. Open that period again under Types and periods first.',
  moveSettled: 'This move has already been settled.',
  figureTaken:
    'This fund already has a figure for that day. Take it out first, or enter another day.',
  figureRemoved: 'This figure has already been taken out.',
  entryRemoved: 'This has already been taken out.',
  entryTaken: 'This has already been charged.',
  chargeNameTaken: 'Another charge already has this name. Enter a different name.',
  chargeOnFund: 'This fund is already charged this. End that one first.',
  chargeSelf: 'This charge is paid to this fund, so it cannot be put on it.',
  chargeToClosed:
    'The fund a charge is paid to is closed. Open that fund again, or leave the charge out.',
  chargeArchived: 'This charge is archived, so it cannot be put on a fund.',
  chargeUsed: 'It has already been charged for days after that. Take those charges out first.',
  chargeChanged:
    'What is due has changed since you opened this page. Check the new amounts, then try again.',
  chargeNoFigure:
    'Add a balance from your accounts first, so there is something to work it out from.',
  incomeCapital:
    'Income with no fund of its own goes to this fund, so its gifts cannot go to capital. Choose another one for it under Types and periods first.',
  viewRemoved: 'This has already been taken out.',
  statementStart:
    'This fund has no balance from your accounts before that day. Start later, or add a balance for the day before.',
  incomeFund:
    'Income with no fund of its own goes to this fund. Choose another one for it under Types and periods first.',
} as const;

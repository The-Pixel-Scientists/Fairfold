// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The budget and payment schedule's messages, in the words of
// docs/CONTENT-STYLE.md: what is wrong and how to fix it. None repeats a
// submitted value.

import { inOurWords } from '@pixel-scientists/domain/platform';

/** Payments has no rate for the award's currency yet (#144). */
export const noRateMessage = (currency: string): string =>
  `Record an exchange rate for ${currency} in Settings before sending this payment, so Payments can total it with the rest.`;

export const financeMessages = {
  category: 'Enter a category, such as Staff or Equipment.',
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  year: 'Enter a year from 2000 to 2100.',
  quarter: 'Choose a quarter from 1 to 4, or the whole year.',
  amount: 'Enter an amount, such as 2500 or 2500.50.',
  amountTooLarge: 'Enter an amount of 1,000,000,000 or less.',
  paymentAmount: 'Enter an amount of more than 0.',
  lineOnce: 'Each category appears once for each year or quarter. Add the amounts together.',
  condition: 'Say what this payment depends on, such as an accepted progress report.',
  noCondition: 'Leave the condition empty for a payment the funder is bound to make.',
  dueOn: 'Enter the date the payment is due.',
  paidOn: 'Enter the date the payment was made, or leave it empty.',
  paidInFuture:
    'A payment cannot be paid on a day still to come. Enter the day it was made, or leave it empty.',
  paidByPayments:
    'Leave this empty. Payments is switched on, so the date comes from the payment run that pays it. Send the payment to Payments instead. You can only enter a date before Payments was switched on.',
  notAwarded:
    'This application has no award, so it has no payments. Record an award in its decision first.',
  overAward: 'These payments add up to more than the award. Lower them, or change the award.',
  scheduleOverAward:
    'The payments scheduled add up to more than the award, so none can be sent. Lower them to fit the award first.',
  instalmentGone:
    'One of these payments is no longer on the schedule. Reload the page, then make your changes again.',
  sentFixed:
    'A payment sent to Payments cannot be changed or removed. Take it back from Payments first.',
  paymentsOff:
    'Payments is not switched on for your organisation. Ask an administrator to switch it on.',
  alreadyPaid: 'This payment is recorded as paid, so it cannot be sent to Payments.',
  notSent: 'This payment has not been sent to Payments.',
  inRun:
    'This payment is in a payment run. Ask whoever made the run to cancel it, then take the payment back.',
  paidInPayments: 'This payment has been paid, so it cannot be taken back.',
  budgetNotAsked: 'This round does not ask for a project budget.',
  budgetRequired: 'Add your project budget before you submit.',
  budgetFixed:
    'This application has been submitted, so its budget can no longer change here. Send the funder a message if it needs to change.',
  months: 'Choose from 1 to 36 months.',
  from: 'Enter the first month as a year and month, such as 2027-04.',
} as const;

export type FinanceMessage = (typeof financeMessages)[keyof typeof financeMessages];

/** Options that attach a catalogue message to a check. */
export function says(message: FinanceMessage) {
  return inOurWords(message);
}

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The payments each bank line can be matched to, and what a member's choice
// comes to against the line.

import type { Currency } from '@pixel-scientists/domain/platform';

import type { Bank, BankPayment } from '../../contracts/index.ts';
import { formatDate, paymentsCount, pounds } from '../words.ts';
import { daysApart, names, NEAR_DAYS, totalOf, type FoundLine } from './match.ts';
import type { ReadLine } from './rows.ts';

/** Matched to nothing: the line is left out. */
export const LEFT_OUT = '';

/** A payment, or what is left to match of a whole run. */
export interface Choice {
  readonly value: string;
  readonly label: string;
  readonly payments: readonly BankPayment[];
}

const paymentValue = (payment: BankPayment) => `payment:${payment.requestId}`;
const runValue = (runId: string) => `run:${runId}`;

export interface Choices {
  readonly byValue: ReadonlyMap<string, Choice>;
  readonly all: readonly Choice[];
}

/** Every payment and run that is recorded as paid and not matched yet. */
export function choicesIn({ payments }: Pick<Bank, 'payments'>): Choices {
  const paid = payments.filter(({ paidOn }) => paidOn !== null);
  const free = paid.filter(({ lineId }) => lineId === null);
  const sizes = new Map(
    [...Map.groupBy(paid, ({ runId }) => runId)].map(([runId, of]) => [runId, of.length]),
  );
  const runs = [...Map.groupBy(free, ({ runId }) => runId)]
    .filter(([, of]) => of.length > 1)
    .map(([runId, of]): Choice => {
      const whole = of.length === sizes.get(runId);
      return {
        value: runValue(runId),
        label: `${whole ? 'The run' : 'The rest of the run'} paid on ${formatDate(of[0]?.paidOn ?? '')}, ${paymentsCount(of.length)}, ${pounds(totalOf(of), of[0]?.currency ?? 'GBP')}`,
        payments: of,
      };
    });
  const singles = free.map((payment): Choice => ({
    value: paymentValue(payment),
    label: `${payment.payeeName}, ${pounds(payment.amountMinor, payment.currency)}, paid on ${formatDate(payment.paidOn ?? '')}, ${payment.reference}`,
    payments: [payment],
  }));
  const all = [...runs, ...singles];
  return { all, byValue: new Map(all.map((choice) => [choice.value, choice])) };
}

/** What a line looks like it paid, as a choice. */
export function likeliest({ finding }: Pick<FoundLine, 'finding'>): string {
  const [first] = finding.kind === 'found' ? finding.payments : [];
  if (first === undefined || finding.kind !== 'found') return LEFT_OUT;
  return finding.by === 'run' ? runValue(first.runId) : paymentValue(first);
}

/** What each line is matched to before anyone changes it: nothing, where only the amount is the same. */
export const suggested = (line: Pick<FoundLine, 'finding'>): string =>
  line.finding.kind === 'found' && line.finding.by === 'amount' ? LEFT_OUT : likeliest(line);

/** The most choices one line offers besides its likeliest. A browser slows down over many more. */
const OTHERS = 100;

export interface Offered {
  /** The same amount, or a payee the line names. */
  readonly likely: readonly Choice[];
  readonly others: readonly Choice[];
  /** How many more there are, further from the line's day. */
  readonly more: number;
}

/** The choices for one line, those nearest its day first, with the one chosen always among them. */
export function offeredFor(line: ReadLine, choices: Choices, chosen: string): Offered {
  const days = new Map(
    choices.all.map((choice) => [
      choice,
      daysApart(line.leftOn, choice.payments[0]?.paidOn ?? line.leftOn),
    ]),
  );
  const near = [...choices.all].sort((a, b) => (days.get(a) ?? 0) - (days.get(b) ?? 0));
  const isLikely = (choice: Choice) => {
    const [only] = choice.payments;
    return (
      totalOf(choice.payments) === line.amountMinor ||
      (choice.payments.length === 1 && only !== undefined && names(line.all, only.payeeName))
    );
  };
  const likely = near.filter(isLikely);
  const rest = near.filter((choice) => !likely.includes(choice));
  const others = rest.filter((choice, index) => index < OTHERS || choice.value === chosen);
  return { likely, others, more: rest.length - others.length };
}

/** What the bank took over what the payments come to, or null where the currencies are not the same. */
export function differenceOf(
  line: ReadLine,
  { payments }: Choice,
  currency: Currency,
): number | null {
  return payments.every((payment) => payment.currency === currency)
    ? line.amountMinor - totalOf(payments)
    : null;
}

/** What was asked for beside what the bank took, or null where they are the same. */
export function askedWords(
  tookMinor: number,
  payments: readonly Pick<BankPayment, 'amountMinor' | 'currency'>[],
  currency: Currency,
): string | null {
  const [first] = payments;
  if (first === undefined) return null;
  const asked = payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  if (payments.some((payment) => payment.currency !== first.currency)) return null;
  if (first.currency !== currency) return `${pounds(asked, first.currency)} asked for`;
  const over = tookMinor - asked;
  return over === 0
    ? null
    : `${pounds(Math.abs(over), currency)} ${over > 0 ? 'more' : 'less'} than the ${pounds(asked, currency)} asked for`;
}

/** Whether the bank took it on a day so far from the one recorded that somebody should look. */
export const isFarApart = (line: ReadLine, { payments }: Choice): boolean =>
  payments.some(({ paidOn }) => daysApart(line.leftOn, paidOn ?? line.leftOn) > NEAR_DAYS);

/** Two lines matched to the same payment, or none. */
export function chosenTwice(
  matched: readonly { readonly line: ReadLine; readonly choice: Choice }[],
): { readonly first: ReadLine; readonly second: ReadLine; readonly payment: BankPayment } | null {
  const seen = new Map<string, ReadLine>();
  for (const { line, choice } of matched) {
    for (const payment of choice.payments) {
      const first = seen.get(payment.requestId);
      if (first !== undefined) return { first, second: line, payment };
      seen.set(payment.requestId, line);
    }
  }
  return null;
}

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which payments each line of a bank's export looks like it paid. Nothing
// here is sent or kept: a person goes through every line first.
//
// The payment file gives the bank a reference for each payment, so a line
// that shows one is as good as certain. Where the bank takes a run as one
// sum, its line has the run's total. Anything else is a guess from the
// amount, the day and the payee's name.

import type { Currency } from '@pixel-scientists/domain/platform';

import { BANK_NEAR_DAYS } from '../../contracts/index.ts';
import type { Bank, BankLine, BankPayment } from '../../contracts/index.ts';
import type { ReadLine } from './rows.ts';

/** How long after a payment's day, or before it, its line may be dated. */
export const NEAR_DAYS = BANK_NEAR_DAYS;

/** What a bank's charge or a slip may have moved an amount by, in minor units, where a tenth is less. */
const NEAR_AMOUNT = 5_000;

/** The most an amount may be out and still be "a little out": never half of a small payment. */
const mostOut = (amountMinor: number): number =>
  Math.max(amountMinor / 10, Math.min(NEAR_AMOUNT, amountMinor / 2));

/** How far from a payment's day a line of its payee and amount is still named to a person. */
const FAR_DAYS = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How the payments of a line were found. */
export type FoundBy = 'reference' | 'run' | 'name' | 'amount';

export type Finding =
  /** Payments it looks like it paid. */
  | { readonly kind: 'found'; readonly by: FoundBy; readonly payments: readonly BankPayment[] }
  /** Matched already, from this file or one like it: it shows our reference or names the payee. */
  | { readonly kind: 'before'; readonly line: BankLine }
  /** The day and amount of lines matched before, with nothing on it to say it is one of them. */
  | { readonly kind: 'alike'; readonly lines: readonly BankLine[] }
  /** For a payment that another line has paid. */
  | {
      readonly kind: 'double';
      readonly payment: BankPayment;
      /** The line in this file that paid it, or null where it was matched before. */
      readonly otherLine: number | null;
    }
  /** For a run that has been released and not recorded as paid. */
  | { readonly kind: 'released'; readonly payments: readonly BankPayment[] }
  /** Names the payee, with an amount a little out, as a bank's charge leaves it, or a day far off. */
  | { readonly kind: 'close'; readonly payment: BankPayment }
  | { readonly kind: 'none' };

export interface FoundLine {
  readonly read: ReadLine;
  readonly finding: Finding;
}

/** Days between two dates, either way. */
export const daysApart = (a: string, b: string): number =>
  Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

export const totalOf = (payments: readonly Pick<BankPayment, 'amountMinor'>[]): number =>
  payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0);

const wordsIn = (text: string): string[] =>
  text
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

/** What a bank leaves out of an organisation's name. */
const NOISE: ReadonlySet<string> = new Set([
  'THE',
  'LTD',
  'LIMITED',
  'CIC',
  'CIO',
  'PLC',
  'LLP',
  'AND',
]);
/** The most characters of a name some banks keep, with its spaces. */
const SHORTENED = 18;
/** A name shorter than this turns up inside other words. */
const SHORTEST = 5;

/** Every reference of ours in some text, however the bank has spaced it. */
export const referencesIn = (text: string): string[] =>
  [
    ...wordsIn(text)
      .join('')
      .matchAll(/(?=(FF[0-9A-F]{10}))/g),
  ].map((found) => found[1] ?? '');

/** Whether a line names a payee: all of the name, the start a bank keeps, or a person's surname and initials. */
export function names(text: string, payee: string): boolean {
  const line = wordsIn(text);
  const whole = wordsIn(payee);
  const name = whole.filter((word) => !NOISE.has(word));
  const most = whole[0] === 'THE' ? SHORTENED - 'THE '.length : SHORTENED;
  const start = name.join(' ').slice(0, most).replaceAll(' ', '');
  if (
    start.length >= SHORTEST &&
    line
      .filter((word) => !NOISE.has(word))
      .join('')
      .includes(start)
  ) {
    return true;
  }
  const last = name.at(-1) ?? '';
  return (
    name.length > 1 &&
    last.length >= 3 &&
    line.includes(last) &&
    name.every((word) => line.includes(word) || line.includes(word.slice(0, 1)))
  );
}

/** How many letters from the start of a payee's name a line holds, however the bank has cut it. */
function lettersOf(text: string, payee: string): number {
  const joined = (words: string) =>
    wordsIn(words)
      .filter((word) => !NOISE.has(word))
      .join('');
  const [line, name] = [joined(text), joined(payee)];
  let length = name.length;
  while (length > 0 && !line.includes(name.slice(0, length))) length -= 1;
  // Fewer turn up inside other words: such a line has a surname and initials.
  return length === name.length || length >= SHORTEST ? length : 0;
}

/**
 * The payments whose payee a line names most fully: the one it holds most of,
 * from the start of the name. So a whole name rules out one that only starts
 * the same, and a long name the bank cut short rules out a short one it begins with.
 */
function fullest<Payment extends Pick<BankPayment, 'payeeName'>>(
  text: string,
  payments: readonly Payment[],
): Payment[] {
  const lengths = new Map(
    payments
      .filter(({ payeeName }) => names(text, payeeName))
      .map((payment) => [payment, lettersOf(text, payment.payeeName)]),
  );
  const most = Math.max(0, ...lengths.values());
  return [...lengths].filter(([, length]) => length === most).map(([payment]) => payment);
}

/** The payments a line names. More than one payee is nobody's. */
function namedOn(text: string, payments: readonly BankPayment[]): BankPayment[] {
  const best = fullest(text, payments);
  return new Set(best.map(({ payeePartyId }) => payeePartyId)).size > 1 ? [] : best;
}

const nearestFirst = <Pair extends { readonly days: number }>(pairs: readonly Pair[]): Pair[] =>
  [...pairs].sort((one, other) => one.days - other.days);

/** Looks at every line together, so one payment is found for one line. */
export function findPayments(
  lines: readonly ReadLine[],
  bank: Pick<Bank, 'payments' | 'lines'>,
  currency: Currency,
): FoundLine[] {
  const found = new Map<ReadLine, Finding>();
  const open = () => lines.filter((line) => !found.has(line));
  const payments = bank.payments.filter((payment) => payment.currency === currency);
  const byReference = new Map(bank.payments.map((payment) => [payment.reference, payment]));
  const stored = new Map(bank.lines.map((line) => [line.id, line]));
  /** The line of this file that each payment is found for. */
  const claimed = new Map<string, ReadLine>();
  const used = new Set<string>();

  const sameAs = (line: ReadLine, kept: BankLine) =>
    kept.leftOn === line.leftOn &&
    kept.amountMinor === line.amountMinor &&
    kept.currency === currency;
  const free = (payment: BankPayment) =>
    payment.paidOn !== null && payment.lineId === null && !claimed.has(payment.requestId);
  const waiting = (payment: BankPayment) => payment.paidOn === null;
  /** Whether a line names this payee, and no other payee of ours more fully. */
  const mayBeFor = (line: ReadLine, payment: Pick<BankPayment, 'payeeName'>) =>
    fullest(line.all, [...payments, payment]).includes(payment);
  const claim = (line: ReadLine, by: FoundBy, of: readonly BankPayment[]) => {
    for (const { requestId } of of) claimed.set(requestId, line);
    found.set(line, { kind: 'found', by, payments: of });
  };

  // 1. The payment file's own reference.
  const named = new Map<BankPayment, ReadLine[]>();
  for (const line of lines) {
    const payment = referencesIn(line.all).flatMap((ref) => byReference.get(ref) ?? [])[0];
    if (payment !== undefined) named.set(payment, [...(named.get(payment) ?? []), line]);
  }
  for (const [payment, theirs] of named) {
    if (payment.paidOn === null) {
      for (const line of theirs) found.set(line, { kind: 'released', payments: [payment] });
      continue;
    }
    const { paidOn } = payment;
    const kept = payment.lineId === null ? undefined : stored.get(payment.lineId);
    const order = [...theirs].sort(
      (one, other) =>
        Number(other.amountMinor === payment.amountMinor) -
          Number(one.amountMinor === payment.amountMinor) ||
        daysApart(one.leftOn, paidOn) - daysApart(other.leftOn, paidOn),
    );
    for (const line of order) {
      if (payment.lineId === null && !claimed.has(payment.requestId)) {
        claim(line, 'reference', [payment]);
      } else if (kept !== undefined && !used.has(kept.id) && sameAs(line, kept)) {
        used.add(kept.id);
        found.set(line, { kind: 'before', line: kept });
      } else {
        const otherLine = claimed.get(payment.requestId)?.line ?? null;
        found.set(line, { kind: 'double', payment, otherLine });
      }
    }
  }

  // 2. The day and amount of a line matched before, and the name of its payee.
  for (const kept of bank.lines) {
    if (used.has(kept.id)) continue;
    const theirs = open().find(
      (line) => sameAs(line, kept) && kept.payments.some((of) => mayBeFor(line, of)),
    );
    if (theirs === undefined) continue;
    used.add(kept.id);
    found.set(theirs, { kind: 'before', line: kept });
  }
  // With no name on it, a line may be one of those or may be for something
  // else, since nothing of a bank's own words is kept. So a person is told,
  // and is not offered to undo a match that may be another line's (#796).
  for (const line of open()) {
    const alike = bank.lines.filter((kept) => !used.has(kept.id) && sameAs(line, kept));
    const isAnothers = payments.some(
      (payment) =>
        free(payment) &&
        payment.amountMinor === line.amountMinor &&
        names(line.all, payment.payeeName),
    );
    if (alike.length > 0 && !isAnothers) found.set(line, { kind: 'alike', lines: alike });
  }

  const near = () =>
    open().flatMap((line) =>
      payments
        .filter((payment) => free(payment) && payment.amountMinor === line.amountMinor)
        .map((payment) => ({
          line,
          payment,
          days: daysApart(line.leftOn, payment.paidOn ?? ''),
        }))
        .filter(({ days }) => days <= NEAR_DAYS),
    );

  // 3. The amount and the payee's name.
  const byLine = [...Map.groupBy(near(), ({ line }) => line)].flatMap(([line, pairs]) => {
    const theirs = new Set(
      namedOn(
        line.all,
        pairs.map(({ payment }) => payment),
      ),
    );
    return pairs.filter(({ payment }) => theirs.has(payment) && mayBeFor(line, payment));
  });
  const alike = Map.groupBy(
    byLine,
    ({ payment }) => `${payment.payeePartyId} ${String(payment.amountMinor)}`,
  );
  for (const pairs of alike.values()) {
    // As many lines as payments are paired in the order of their days, so a
    // week's gap between two does not cross them over.
    const theirLines = [...new Set(pairs.map(({ line }) => line))].sort((one, other) =>
      one.leftOn.localeCompare(other.leftOn),
    );
    const theirPayments = [...new Set(pairs.map(({ payment }) => payment))].sort((one, other) =>
      (one.paidOn ?? '').localeCompare(other.paidOn ?? ''),
    );
    const inOrder = theirLines.flatMap(
      (line, index) =>
        pairs.find((pair) => pair.line === line && pair.payment === theirPayments[index]) ?? [],
    );
    const whole =
      theirLines.length === theirPayments.length && inOrder.length === theirLines.length;
    for (const { line, payment } of whole ? inOrder : nearestFirst(pairs)) {
      if (!found.has(line) && free(payment)) claim(line, 'name', [payment]);
    }
  }

  // 4. A whole run taken as one sum, unless one payment has that amount too.
  const either = new Set(near().map(({ line }) => line));
  const runs = [...Map.groupBy(payments, (payment) => payment.runId).values()].filter(
    (of) => of.length > 1,
  );
  const totals = runs
    .filter((run) => run.every(free))
    .flatMap((run) =>
      open()
        .filter((line) => line.amountMinor === totalOf(run))
        .map((line) => ({ line, run, days: daysApart(line.leftOn, run[0]?.paidOn ?? '') }))
        .filter(({ days }) => days <= NEAR_DAYS),
    );
  const unsure = new Set(totals.filter(({ line }) => either.has(line)).map(({ line }) => line));
  for (const { line, run } of nearestFirst(totals)) {
    if (!found.has(line) && !unsure.has(line) && run.every(free)) claim(line, 'run', run);
  }

  // 5. For what is left, whatever says the money has gone twice or too soon.
  for (const line of open()) {
    const paid = (payment: BankPayment) =>
      payment.paidOn !== null &&
      payment.amountMinor === line.amountMinor &&
      daysApart(line.leftOn, payment.paidOn) <= NEAR_DAYS &&
      mayBeFor(line, payment);
    // Not twice where the line may as well be a payment that has no line yet.
    const twice = payments.some((payment) => free(payment) && paid(payment))
      ? undefined
      : payments.find((payment) => !free(payment) && paid(payment));
    const early = payments.find(
      (payment) =>
        waiting(payment) && payment.amountMinor === line.amountMinor && mayBeFor(line, payment),
    );
    const run = runs.find((of) => of.every(waiting) && totalOf(of) === line.amountMinor);
    if (early !== undefined) found.set(line, { kind: 'released', payments: [early] });
    else if (run !== undefined) found.set(line, { kind: 'released', payments: run });
    else if (twice !== undefined) {
      const otherLine = claimed.get(twice.requestId)?.line ?? null;
      found.set(line, { kind: 'double', payment: twice, otherLine });
    }
  }

  // 6. The amount alone, where only one payment and one line have it. The page
  // names the payment and leaves choosing it to a person.
  const pairs = near();
  const paymentsOf = Map.groupBy(pairs, ({ line }) => line);
  const linesOf = Map.groupBy(pairs, ({ payment }) => payment);
  for (const { line, payment } of pairs) {
    if (
      !unsure.has(line) &&
      paymentsOf.get(line)?.length === 1 &&
      linesOf.get(payment)?.length === 1
    ) {
      claim(line, 'amount', [payment]);
    }
  }

  // 7. The name, with an amount a little out or a day far off. A person chooses it, or not (#799).
  const offered = new Set<BankPayment>();
  for (const line of open()) {
    const close = payments.filter(
      (payment) =>
        free(payment) &&
        !offered.has(payment) &&
        (payment.amountMinor === line.amountMinor
          ? daysApart(line.leftOn, payment.paidOn ?? '') <= FAR_DAYS
          : Math.abs(payment.amountMinor - line.amountMinor) < mostOut(payment.amountMinor) &&
            daysApart(line.leftOn, payment.paidOn ?? '') <= NEAR_DAYS) &&
        mayBeFor(line, payment),
    );
    const [payment] = namedOn(line.all, close).sort(
      (one, other) =>
        Math.abs(one.amountMinor - line.amountMinor) -
          Math.abs(other.amountMinor - line.amountMinor) ||
        daysApart(line.leftOn, one.paidOn ?? '') - daysApart(line.leftOn, other.paidOn ?? ''),
    );
    if (payment === undefined) continue;
    offered.add(payment);
    found.set(line, { kind: 'close', payment });
  }

  return lines.map((read) => ({ read, finding: found.get(read) ?? { kind: 'none' } }));
}

/**
 * Lines matched before, of the days a file covers, that it has no line left
 * for: one line of a bank may have been matched twice (#741). Where two are of
 * one day and amount and nothing tells them apart, both are listed.
 */
export function notInFile(
  lines: readonly FoundLine[],
  kept: readonly BankLine[],
  days: { readonly first: string; readonly last: string },
  currency: Currency,
): BankLine[] {
  const keyOf = ({ leftOn, amountMinor }: { leftOn: string; amountMinor: number }) =>
    `${leftOn} ${String(amountMinor)}`;
  const placed = new Set(
    lines.flatMap(({ finding }) => (finding.kind === 'before' ? [finding.line.id] : [])),
  );
  const alike = Map.groupBy(
    lines.filter(({ finding }) => finding.kind === 'alike'),
    ({ read }) => keyOf(read),
  );
  const covered = kept.filter(
    (line) =>
      line.currency === currency &&
      line.leftOn >= days.first &&
      line.leftOn <= days.last &&
      !placed.has(line.id),
  );
  return [...Map.groupBy(covered, keyOf)].flatMap(([key, of]) =>
    of.length > (alike.get(key)?.length ?? 0) ? of : [],
  );
}

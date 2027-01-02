// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A giving site's file read into payments, in the browser, before anything
// is sent.

import { readDay } from '@pixel-scientists/domain/platform';
import type { CsvRow } from '@pixel-scientists/domain/platform';

import {
  asSold,
  fullIdOf,
  inAnotherCurrency,
  PAYMENT_REFERENCE_PATTERN,
  paymentFileKind,
  readSignedAmount,
  unnamedPayout,
  wentOut,
} from '../../contracts/index.ts';
import type { FilePlatform, PaymentFileField, PaymentFileRow } from '../../contracts/index.ts';
import type { UnreadRow } from '../import/rows.ts';

export type FileColumnsOf = Readonly<Partial<Record<PaymentFileField, number | undefined>>>;

export interface ReadFile {
  readonly rows: readonly PaymentFileRow[];
  readonly unread: readonly UnreadRow[];
  /** Rows that are nothing to do with a donor, such as a withdrawal or a payment that failed. */
  readonly passed: number;
  /** Whether some days are written month first, so that others may have been read the wrong way round. */
  readonly monthFirst: boolean;
}

/** What a file writes where a payment is in no payout yet. JustGiving’s donation report writes 0. */
const NO_PAYOUT = /^(?:awaiting.*|pending|not (?:yet )?paid.*|none|n\/?a|0+|-+)$/i;
const isMonthFirst = (value: string): boolean => {
  const [, first, second] = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}\b/.exec(value) ?? [];
  return Number(first) <= 12 && Number(second) > 12;
};
/** What a site says of Gift Aid it has not claimed: `Unclaimed`, `N/A`. */
const isClaimed = (status: string): boolean =>
  /^(?:submitted|claimed|paid|received)\b/i.test(status);

const text = (value: string, most: number): string =>
  value.replaceAll(/\s+/g, ' ').trim().slice(0, most).trimEnd();

export function readPaymentRows(
  file: readonly CsvRow[],
  columns: FileColumnsOf,
  {
    platform,
    claimsGiftAid,
    giftAidReport,
    headings,
    currency,
    digits,
    today,
  }: {
    platform: FilePlatform;
    /** Where the site does not, a Gift Aid column is only what it might have come to. */
    claimsGiftAid: boolean;
    /** Whether every row is Gift Aid the site paid, for a donation that comes in another file. */
    giftAidReport: boolean;
    headings: boolean;
    currency: string;
    digits: number;
    today: string;
  },
): ReadFile {
  const rows: PaymentFileRow[] = [];
  const unread: UnreadRow[] = [];
  let passed = 0;
  let monthFirst = false;
  const seen = new Set<string>();
  /** Whether a column has anything below zero in it, so that its sign says which way money went. */
  const hasBelow = (field: 'amount' | 'net') => {
    const at = columns[field];
    return (
      at !== undefined &&
      file.some(
        ({ cells }, index) =>
          !(headings && index === 0) && (readSignedAmount(cells[at] ?? '', digits) ?? 0) < 0,
      )
    );
  };
  const amountSigned = hasBelow('amount');
  const netSigned = hasBelow('net');
  file.forEach(({ row: line, cells }, index) => {
    if (headings && index === 0) return;
    const cell = (field: PaymentFileField) => {
      const at = columns[field];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const wrong = (why: string) => {
      unread.push({ line, why });
    };
    /** An amount the file may leave out: zero where it does, null where it cannot be read. */
    const optional = (field: PaymentFileField) =>
      cell(field) === '' ? 0 : readSignedAmount(cell(field), digits);

    const amount = readSignedAmount(cell('amount'), digits);
    const net = cell('net') === '' ? undefined : readSignedAmount(cell('net'), digits);
    let kind =
      amount === null || amount === 0
        ? null
        : giftAidReport
          ? amount > 0
            ? 'gift_aid'
            : 'gift_aid_back'
          : paymentFileKind(platform, {
              type: cell('type'),
              status: cell('status'),
              category: cell('category'),
              amountMinor: amount,
              below: amount < 0 || (net ?? 0) < 0,
              signed: amountSigned || (netSigned && cell('net') !== ''),
            });
    if (kind === 'unclear') {
      wrong(
        `It is marked “${cell('type')}”, and nothing in the file says whether the money went out or came back.`,
      );
      return;
    }
    const payout = cell('payout');
    const inPayout = payout !== '' && !NO_PAYOUT.test(payout);
    if (amount !== null && amount !== 0 && kind === null && inPayout && (net ?? 0) !== 0) {
      // Whatever the site calls it, the payout has less in it for a row below zero.
      if ((net ?? 0) > 0) {
        wrong(
          `It is marked “${cell('type') || cell('status')}” and is in a payout, so we cannot tell what it was.`,
        );
        return;
      }
      kind = asSold('refund', cell('category'));
    }
    if (amount === 0 || (amount !== null && kind === null)) {
      passed += 1;
      return;
    }
    if (amount === null || kind === null) {
      wrong(`“${cell('amount')}” is not an amount we can read.`);
      return;
    }
    if ((kind === 'gift_aid' || kind === 'gift_aid_back') && !claimsGiftAid) {
      wrong('It is Gift Aid the site paid. Say that the site claims the Gift Aid to take it in.');
      return;
    }
    if (cell('currency') !== '' && cell('currency').toUpperCase() !== currency) {
      wrong(`It is in ${cell('currency')}. Take in one currency at a time.`);
      return;
    }
    const [abroad] = (['amount', 'net', 'fee', 'giftAid'] as const).flatMap(
      (field) => inAnotherCurrency(cell(field), currency) ?? [],
    );
    if (abroad !== undefined) {
      wrong(abroad);
      return;
    }
    monthFirst ||= isMonthFirst(cell('takenOn')) || isMonthFirst(cell('payoutOn'));
    const takenOn = readDay(cell('takenOn'));
    if (takenOn === null) {
      wrong(
        isMonthFirst(cell('takenOn'))
          ? `“${cell('takenOn')}” is written month first.`
          : `“${cell('takenOn')}” is not a day we can read.`,
      );
      return;
    }
    if (takenOn > today) {
      wrong('Its day has not come yet.');
      return;
    }
    const reference = cell('reference');
    if (!PAYMENT_REFERENCE_PATTERN.test(reference)) {
      wrong(
        reference === ''
          ? 'It has no reference, so we could not tell it from another payment.'
          : 'Its reference is too long, or has something odd in it.',
      );
      return;
    }
    const claimed =
      kind === 'payment' &&
      claimsGiftAid &&
      (columns.giftAidStatus === undefined || isClaimed(cell('giftAidStatus')));
    const giftAid = claimed ? optional('giftAid') : 0;
    const fee = optional('fee');
    if (giftAid === null || net === null || fee === null) {
      wrong('Its fee, Gift Aid or amount after fees cannot be read.');
      return;
    }
    const size = Math.abs(amount);
    const out = wentOut(kind);
    // Where what is left after fees is no more than the donation, the Gift Aid was not paid with it.
    const aid = net !== undefined && Math.abs(net) <= size ? 0 : Math.abs(giftAid);
    // The amount after fees is what reaches the bank, so it says more than a single fee can.
    const inTheRow = (out ? -size : size) + aid;
    const read: PaymentFileRow = {
      kind,
      reference,
      about:
        (out || kind === 'dispute_won') && PAYMENT_REFERENCE_PATTERN.test(cell('about'))
          ? cell('about')
          : null,
      takenOn,
      amountMinor: size,
      feeMinor:
        net === undefined
          ? out
            ? -Math.abs(fee)
            : Math.abs(fee)
          : inTheRow - (out ? -Math.abs(net) : net),
      giftAidMinor: aid,
      giftAidLeft: kind === 'payment' && claimsGiftAid && !claimed,
      payerName: text(cell('name') || `${cell('firstName')} ${cell('lastName')}`, 200),
      payerEmail: text(cell('email'), 254),
      detail: text(cell('detail'), 300),
      payout: null,
    };
    let row = read;
    if (inPayout) {
      const on = cell('payoutOn') === '' ? takenOn : readDay(cell('payoutOn'));
      if (on === null || !PAYMENT_REFERENCE_PATTERN.test(payout)) {
        wrong('Its payout reference or the day of the payout cannot be read.');
        return;
      }
      // One still on its way comes in with a later file, once it has arrived.
      if (on <= today) row = { ...read, payout: { reference: payout, on } };
    }
    const id = fullIdOf(platform, kind, row);
    if (seen.has(id)) {
      wrong('An earlier row of this file has the same reference.');
      return;
    }
    seen.add(id);
    rows.push(row);
  });
  return { rows, unread, passed, monthFirst };
}

/** What some rows bring to the bank between them. */
export const reached = (rows: readonly PaymentFileRow[]): number =>
  rows.reduce(
    (sum, { kind, amountMinor, giftAidMinor, feeMinor }) =>
      sum + (wentOut(kind) ? -amountMinor : amountMinor) + giftAidMinor - feeMinor,
    0,
  );

/**
 * The rows to take in. Those that name no payout are in one of their own
 * where somebody says which day they reached the bank. Until then, money that
 * was no gift has nowhere to go.
 */
export function rowsToTake(
  rows: readonly PaymentFileRow[],
  arrivedOn: string | null,
): PaymentFileRow[] {
  const first = rows.find(({ payout }) => payout === null);
  const payout =
    arrivedOn === null || first === undefined
      ? null
      : { reference: unnamedPayout(arrivedOn, first.reference), on: arrivedOn };
  return rows
    .map((row) => (row.payout === null ? { ...row, payout } : row))
    .filter((row) => row.payout !== null || (row.kind !== 'other_in' && row.kind !== 'other_out'));
}

export interface FilePayout {
  readonly reference: string;
  readonly on: string;
  readonly payments: number;
  /** What the rows come to, which the bank statement should show. */
  readonly amountMinor: number;
}

/** The payouts a file names, for somebody to hold against their bank statement. */
export function payoutsIn(rows: readonly PaymentFileRow[]): FilePayout[] {
  const payouts = new Map<string, FilePayout>();
  for (const row of rows) {
    const { payout, kind } = row;
    if (payout === null) continue;
    const had = payouts.get(payout.reference);
    payouts.set(payout.reference, {
      reference: payout.reference,
      on: had === undefined || payout.on > had.on ? payout.on : had.on,
      payments: (had?.payments ?? 0) + (kind === 'payment' ? 1 : 0),
      amountMinor: (had?.amountMinor ?? 0) + reached([row]),
    });
  }
  return [...payouts.values()].toSorted((a, b) => b.on.localeCompare(a.on));
}

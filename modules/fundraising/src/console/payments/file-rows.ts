// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A giving site's file read into payments, in the browser, before anything
// is sent.

import { readDay } from '@pixel-scientists/domain/platform';
import type { CsvRow } from '@pixel-scientists/domain/platform';

import {
  entryIdOf,
  PAYMENT_REFERENCE_PATTERN,
  paymentFileKind,
  readSignedAmount,
} from '../../contracts/index.ts';
import type { FilePlatform, PaymentFileField, PaymentFileRow } from '../../contracts/index.ts';
import type { UnreadRow } from '../import/rows.ts';

export type FileColumnsOf = Readonly<Partial<Record<PaymentFileField, number | undefined>>>;

export interface ReadFile {
  readonly rows: readonly PaymentFileRow[];
  readonly unread: readonly UnreadRow[];
  /** Rows that are nothing to do with a donor, such as a withdrawal or a payment that failed. */
  readonly passed: number;
}

const text = (value: string, most: number): string =>
  value.replaceAll(/\s+/g, ' ').trim().slice(0, most).trimEnd();

export function readPaymentRows(
  file: readonly CsvRow[],
  columns: FileColumnsOf,
  {
    platform,
    claimsGiftAid,
    headings,
    currency,
    digits,
    today,
  }: {
    platform: FilePlatform;
    /** Where the site does not, a Gift Aid column is only what it might have come to. */
    claimsGiftAid: boolean;
    headings: boolean;
    currency: string;
    digits: number;
    today: string;
  },
): ReadFile {
  const rows: PaymentFileRow[] = [];
  const unread: UnreadRow[] = [];
  let passed = 0;
  const seen = new Set<string>();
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
    const kind =
      amount === null || amount === 0
        ? null
        : paymentFileKind(platform, {
            type: cell('type'),
            status: cell('status'),
            amountMinor: amount,
          });
    if (amount === 0 || (amount !== null && kind === null)) {
      passed += 1;
      return;
    }
    if (amount === null || kind === null) {
      wrong(`“${cell('amount')}” is not an amount we can read.`);
      return;
    }
    if (cell('currency') !== '' && cell('currency').toUpperCase() !== currency) {
      wrong(`It is in ${cell('currency')}. Take in one currency at a time.`);
      return;
    }
    const takenOn = readDay(cell('takenOn'));
    if (takenOn === null) {
      wrong(`“${cell('takenOn')}” is not a day we can read.`);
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
    const giftAid = kind === 'payment' && claimsGiftAid ? optional('giftAid') : 0;
    const net = cell('net') === '' ? undefined : readSignedAmount(cell('net'), digits);
    const fee = optional('fee');
    if (giftAid === null || net === null || fee === null) {
      wrong('Its fee, Gift Aid or amount after fees cannot be read.');
      return;
    }
    const aid = Math.abs(giftAid);
    // The amount after fees is what reaches the bank, so it says more than a single fee can.
    const inTheRow = (kind === 'refund' ? -Math.abs(amount) : Math.abs(amount)) + aid;
    const row: PaymentFileRow = {
      kind,
      reference,
      about:
        kind === 'refund' && PAYMENT_REFERENCE_PATTERN.test(cell('about')) ? cell('about') : null,
      takenOn,
      amountMinor: Math.abs(amount),
      feeMinor:
        net === undefined
          ? kind === 'refund'
            ? -Math.abs(fee)
            : Math.abs(fee)
          : inTheRow - (kind === 'refund' ? -Math.abs(net) : net),
      giftAidMinor: aid,
      payerName: text(cell('name') || `${cell('firstName')} ${cell('lastName')}`, 200),
      payerEmail: text(cell('email'), 254),
      detail: text(cell('detail'), 300),
      payout: null,
    };
    const id = entryIdOf(platform, kind, row);
    if (seen.has(id)) {
      wrong('An earlier row of this file has the same reference.');
      return;
    }
    const payout = cell('payout');
    if (payout !== '') {
      const on = cell('payoutOn') === '' ? takenOn : readDay(cell('payoutOn'));
      if (on === null || !PAYMENT_REFERENCE_PATTERN.test(payout)) {
        wrong('Its payout reference or the day of the payout cannot be read.');
        return;
      }
      // One still on its way comes in with a later file, once it has arrived.
      if (on <= today) {
        seen.add(id);
        rows.push({ ...row, payout: { reference: payout, on } });
        return;
      }
    }
    seen.add(id);
    rows.push(row);
  });
  return { rows, unread, passed };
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
  for (const { payout, kind, amountMinor, giftAidMinor, feeMinor } of rows) {
    if (payout === null) continue;
    const had = payouts.get(payout.reference);
    payouts.set(payout.reference, {
      reference: payout.reference,
      on: had === undefined || payout.on > had.on ? payout.on : had.on,
      payments: (had?.payments ?? 0) + (kind === 'payment' ? 1 : 0),
      amountMinor:
        (had?.amountMinor ?? 0) +
        (kind === 'refund' ? -amountMinor : amountMinor) +
        giftAidMinor -
        feeMinor,
    });
  }
  return [...payouts.values()].toSorted((a, b) => b.on.localeCompare(a.on));
}

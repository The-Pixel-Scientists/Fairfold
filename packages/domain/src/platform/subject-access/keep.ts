// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an erasure leaves in place because the law says to keep it (ADR
// 0070). UK GDPR Article 17(3) takes such a record out of the right to
// erasure where another law obliges the funder to keep it. Each basis names
// the law and what stays in plain words, so staff can tell the person. A module that keeps
// something answers with one of these bases and a date it ends; it never
// makes up its own words. A record of a kind not listed here is erased.

import { z } from 'zod';

import { tableNameSchema } from './schemas.ts';

interface KeepBasis {
  /** What stays, as the start of a sentence. */
  readonly label: string;
  /** The law or guidance that says for how long, as people cite it. */
  readonly source: string;
  /** Why it stays and for how long, for staff to pass on. */
  readonly why: string;
}

export const keepBases = {
  payment_records: {
    label: 'Bank details that money was paid to',
    source: 'Charities Act 2011, section 131',
    why: 'A charity keeps its accounting records for at least six years after the end of the financial year they belong to. The details a payment used are kept for seven years from the payment, which covers that.',
  },
  gift_aid_records: {
    label: 'Gift Aid declarations',
    source: 'HMRC, Gift Aid declarations',
    why: 'A charity keeps a declaration for six years after the most recent donation it claimed Gift Aid on.',
  },
  request_records: {
    label: 'The record that they asked, and when you answered',
    source: 'UK GDPR, Article 5(2)',
    why: 'You must be able to show that you answered. What they wrote is cleared; the kind of request, its dates and how it ended stay for the period set under Data retention.',
  },
} as const satisfies Readonly<Record<string, KeepBasis>>;

export type KeepBasisId = keyof typeof keepBases;

export const keepBasisSchema = z.enum(Object.keys(keepBases) as [KeepBasisId, ...KeepBasisId[]]);

/** Rows one table keeps on one basis. `until` is the day the last of them may go, or null while it is not yet known. */
export const erasureKeptSchema = z.strictObject({
  basis: keepBasisSchema,
  table: tableNameSchema,
  count: z.int().min(1),
  until: z.iso.date().nullable(),
});

export type ErasureKept = z.infer<typeof erasureKeptSchema>;

/** One line for each reason: two tables kept for the same one say it once, with the later day. */
export function keptByReason(kept: readonly ErasureKept[]): ErasureKept[] {
  const reasons = new Map<string, ErasureKept>();
  for (const next of kept) {
    const held = reasons.get(next.basis);
    const later =
      held === undefined ||
      (held.until !== null && (next.until === null || next.until > held.until));
    if (later) reasons.set(next.basis, next);
  }
  return [...reasons.values()];
}

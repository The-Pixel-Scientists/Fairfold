// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The two counting functions of the database (ADR 0081), and what one
// service's numbers come to over some months for another tool to keep
// (ADR 0092). The functions cover every case and give back numbers alone.

import { casesDb, type Tx } from './context.ts';
import { mayLeave } from './platform.ts';

/** Referred, opened and closed each month, and how many were waiting or open at its end. */
export const monthlyCounts = (tx: Tx, howMany: number) =>
  casesDb(tx)
    .selectFrom((eb) =>
      eb
        .fn<{
          service_id: string;
          month: Date;
          referred: number;
          opened: number;
          closed: number;
          declined: number;
          waiting: number;
          open: number;
        }>('cases.counts', [eb.val(howMany)])
        .as('c'),
    )
    .select((eb) => [
      'c.service_id',
      eb.fn<string>('to_char', ['c.month', eb.val('YYYY-MM')]).as('month'),
      'c.referred',
      'c.opened',
      'c.closed',
      'c.declined',
      'c.waiting',
      'c.open',
    ])
    .execute();

/** The same months by caseload, referral source, reason for ending, outcome and wait. */
export const monthlyBreakdown = (tx: Tx, howMany: number) =>
  casesDb(tx)
    .selectFrom((eb) =>
      eb
        .fn<{
          service_id: string;
          month: Date;
          kind: string;
          code: string;
          result: string | null;
          cases: number;
        }>('cases.breakdown', [eb.val(howMany)])
        .as('b'),
    )
    .select((eb) => [
      'b.service_id',
      eb.fn<string>('to_char', ['b.month', eb.val('YYYY-MM')]).as('month'),
      'b.kind',
      'b.code',
      'b.result',
      'b.cases',
    ])
    .execute();

/** A number another tool may keep: null when it is from 1 to 4, which could point to a person. */
type Shared = number | null;

export interface ServiceFigures {
  readonly name: string;
  /** The framework its cases close against; null for none. */
  readonly frameworkId: string | null;
  readonly referred: Shared;
  readonly opened: Shared;
  readonly closed: Shared;
  /** Of the cases that closed, those that reached each outcome, by its id. An outcome nobody reached is not here. */
  readonly outcomes: ReadonlyMap<string, { readonly reached: Shared; readonly partly: Shared }>;
}

/** The furthest back the counting functions go, in months, the present one included. */
const FURTHEST = 60;

/**
 * What one service's cases come to between two months, `YYYY-MM`, both
 * counted; null when there is no such service. `partly` counts those that
 * reached an outcome in full or in part.
 */
export async function serviceFigures(
  tx: Tx,
  serviceId: string,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<ServiceFigures | null> {
  const service = await casesDb(tx)
    .selectFrom('cases.service')
    .select(['name', 'framework_id'])
    .where('id', '=', serviceId)
    .executeTakeFirst();
  if (service === undefined) return null;
  const ours = <T extends { service_id: string; month: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.service_id === serviceId && row.month >= from && row.month <= to);
  const share = (n: number): Shared => (mayLeave(n) ? n : null);

  const counts = ours(await monthlyCounts(tx, FURTHEST));
  const sum = (of: 'referred' | 'opened' | 'closed') =>
    share(counts.reduce((total, row) => total + row[of], 0));
  const reached = new Map<string, { full: number; part: number }>();
  for (const row of ours(await monthlyBreakdown(tx, FURTHEST))) {
    if (row.kind !== 'outcome') continue;
    const so = reached.get(row.code) ?? { full: 0, part: 0 };
    if (row.result === 'reached') so.full += row.cases;
    if (row.result === 'partly') so.part += row.cases;
    reached.set(row.code, so);
  }
  return {
    name: service.name,
    frameworkId: service.framework_id,
    referred: sum('referred'),
    opened: sum('opened'),
    closed: sum('closed'),
    outcomes: new Map(
      [...reached].map(([id, { full, part }]) => [
        id,
        { reached: share(full), partly: share(full + part) },
      ]),
    ),
  };
}

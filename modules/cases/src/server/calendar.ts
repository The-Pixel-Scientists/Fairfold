// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own booked appointments, for their own calendar link (ADR 0093).
// It reads through the same reach as every list (ADR 0037), and no more of a
// case than its reference, so it is not a reading of the case.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import { appointmentEntry } from '../contracts/index.ts';
import { iso, type Args, type CaseContext, type CaseDependencies } from './context.ts';
import { casesFrom, within } from './rows.ts';

const MOST = 200;

export function calendarHandlers<Context extends CaseContext>(deps: CaseDependencies<Context>) {
  return {
    async myAppointments({
      tx,
      context,
    }: Pick<Args<Context, unknown>, 'tx' | 'context'>): Promise<PathCalendarEntry[]> {
      const rows = await within(casesFrom(tx), deps.reach(context, 'reachable'))
        .innerJoin('cases.appointment as p', 'p.case_id', 'cases.case.id')
        .where('p.membership_id', '=', context.membership.id)
        .where('p.state', '=', 'booked')
        .where('cases.case.erased_at', 'is', null)
        // Shown until its day is over, whenever it ends.
        .where((eb) => eb('p.starts_at', '>', eb.cast<Date>(eb.val(dayAgo()), 'timestamptz')))
        .select([
          'p.id',
          'p.starts_at',
          'p.minutes',
          'cases.case.id as case_id',
          'cases.case.reference',
        ])
        .orderBy('p.starts_at')
        .orderBy('p.id')
        .limit(MOST)
        .execute();
      return rows.map((row) =>
        appointmentEntry(
          { id: row.id, startsAt: iso(row.starts_at), minutes: row.minutes },
          row.reference,
          `/cases/${row.case_id}`,
        ),
      );
    },
  };
}

const dayAgo = () => new Date(Date.now() - 86_400_000).toISOString();

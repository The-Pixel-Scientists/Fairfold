// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The booked interviews of the panels a member sits on, for their own
// calendar link (ADR 0093). It says which job and which stage, and never who
// the candidate is.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import { interviewEntry } from '../contracts/index.ts';
import { iso, peopleDb, type Tx } from './context.ts';

const MOST = 200;

export async function panelCalendar(tx: Tx, membershipId: string): Promise<PathCalendarEntry[]> {
  const rows = await peopleDb(tx)
    .selectFrom('people.slot as t')
    .innerJoin('people.vacancy as v', 'v.id', 't.vacancy_id')
    .innerJoin('people.stage as s', 's.id', 't.stage_id')
    .innerJoin('people.panel_member as p', 'p.vacancy_id', 't.vacancy_id')
    .select([
      't.id',
      't.starts_at',
      't.ends_at',
      't.place',
      'v.id as vacancy_id',
      'v.title',
      's.id as stage_id',
      's.name as stage',
    ])
    .where('p.membership_id', '=', membershipId)
    .where('p.interviews', '=', true)
    .where('v.status', '<>', 'cancelled')
    .where('t.candidate_id', 'is not', null)
    .where('t.outcome', 'is', null)
    .where((eb) => eb('t.ends_at', '>', eb.fn<Date>('now', [])))
    .orderBy('t.starts_at')
    .orderBy('t.id')
    .limit(MOST)
    .execute();
  return rows.map((row) =>
    interviewEntry(
      {
        id: row.id,
        startsAt: iso(row.starts_at),
        endsAt: iso(row.ends_at),
        place: row.place,
        vacancy: { id: row.vacancy_id, name: row.title },
        stage: { id: row.stage_id, name: row.stage },
      },
      // Where the panel works. Not everyone on one may open the vacancy.
      '/recruitment/scoring',
    ),
  );
}

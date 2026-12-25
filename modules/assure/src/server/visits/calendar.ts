// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The planned visits a member is going on, for their own calendar link
// (ADR 0093). It reads no findings, so it is not the audited read of a visit.

import { funderToday } from '@pixel-scientists/db';
import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';
import { organisationSummaries } from '@pixel-scientists/party/server';

import { visitEntry } from '../../contracts/index.ts';
import { assureDb, type Tx } from '../checklists/context.ts';

const MOST = 200;

export async function visitCalendar(tx: Tx, membershipId: string): Promise<PathCalendarEntry[]> {
  const today = await funderToday(tx);
  const rows = await assureDb(tx)
    .selectFrom('assure.monitoring_visit as v')
    .innerJoin('assure.visit_member as m', 'm.visit_id', 'v.id')
    .select((eb) => [
      'v.id',
      'v.organisation_id',
      eb.cast<string>('v.visited_on', 'text').as('visited_on'),
    ])
    .where('m.membership_id', '=', membershipId)
    .where('v.planned', '=', true)
    .where((eb) => eb('v.visited_on', '>=', eb.cast<string>(eb.val(today), 'date')))
    .orderBy('v.visited_on')
    .orderBy('v.id')
    .limit(MOST)
    .execute();
  const names = new Map(
    (
      await organisationSummaries(
        tx,
        rows.map((row) => row.organisation_id),
      )
    ).map(({ id, name }) => [id, name]),
  );
  return rows.flatMap(({ id, organisation_id: organisation, visited_on: visitedOn }) => {
    // An organisation the shared record no longer names, so there is no visit to make.
    const organisationName = names.get(organisation);
    return organisationName === undefined
      ? []
      : [visitEntry({ id, organisationName, visitedOn }, `/assure/visits/${id}`)];
  });
}

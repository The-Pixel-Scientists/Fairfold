// SPDX-License-Identifier: AGPL-3.0-or-later
//
// For an erasure asked for in Settings rather than from a request (#1181):
// the requests the person still has open, so whoever confirms it sees them,
// and the erasure kept on each, so none is left saying that nothing was done.
// Both work whether or not the tool is switched on.

import type { OpenRightsRequest } from '@pixel-scientists/domain/platform/subject-access';

import { privacyDb, type PrivacyContext, type Tx } from '../context.ts';

const TABLE = 'privacy.rights_request';

/** The requests of these people that are not closed, the soonest due first. Never what they wrote. */
export async function openRightsRequests(
  tx: Tx,
  personIds: readonly string[],
): Promise<OpenRightsRequest[]> {
  if (personIds.length === 0) return [];
  const rows = await privacyDb(tx)
    .selectFrom(TABLE)
    .select((eb) => [
      'id',
      'kind',
      eb.cast<string>('received_on', 'text').as('receivedOn'),
      eb.cast<string | null>('due_on', 'text').as('dueOn'),
    ])
    .where('subject_person_id', 'in', [...personIds])
    .where('clock_state', '<>', 'closed')
    .orderBy('due_on', (order) => order.asc().nullsLast())
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ ...row, kind: row.kind as OpenRightsRequest['kind'] }));
}

/** Keeps an erasure on every request these people have open, with an event for each. */
export async function recordErasureElsewhere(
  tx: Tx,
  context: Pick<PrivacyContext, 'membership'> & { audit: Pick<PrivacyContext['audit'], 'record'> },
  personIds: readonly string[],
  jobRequestId: string,
): Promise<void> {
  if (personIds.length === 0) return;
  const rows = await privacyDb(tx)
    .updateTable(TABLE)
    .set({ erasure_job_request_id: jobRequestId, updated_by: context.membership.id })
    .where('subject_person_id', 'in', [...personIds])
    .where('clock_state', '<>', 'closed')
    .returning('id')
    .execute();
  for (const { id } of rows) {
    await context.audit.record({
      action: 'privacy.rights_request.erasure_started',
      entityId: id,
      changes: { [`${TABLE}.erasure_job_request_id`]: { after: jobRequestId } },
    });
  }
}

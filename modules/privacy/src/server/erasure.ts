// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy module's contribution to erasure (ADR 0016, ADR 0027): the
// text a person or staff wrote about the erased party, through
// privacy.erase_subject(), the approved function. It clears each request's
// summary, each task's title, each message and a lifted hold's details, and
// deletes nothing but the files handed to them, which app.erase_file() erases
// (ADR 0030): the tenant must be able to show it answered, so the kind,
// dates, clock events and outcome stay (ADR 0070), and `kept` counts them. The function refuses until the party is erased, so this
// runs after the party module's contribution. It runs whether or not the
// tenant has the module switched on, and a repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';
import { fileErasureRequest } from '@pixel-scientists/party/server';

import { privacyDb, type Tx } from './context.ts';

/** Erases every file handed to the person through one of their requests. */
async function eraseFiles(tx: Tx, partyId: string): Promise<number> {
  const files = await privacyDb(tx)
    .selectFrom('privacy.request_file as f')
    .innerJoin('privacy.rights_request as r', 'r.id', 'f.request_id')
    .select('f.file_id')
    .where('r.subject_person_id', '=', partyId)
    .orderBy('f.file_id')
    .execute();
  if (files.length === 0) return 0;
  const requestId = await fileErasureRequest(tx, [partyId]);
  let erased = 0;
  for (const { file_id } of files) {
    const { done } = await tx
      .selectNoFrom((eb) =>
        eb.fn<boolean>('app.erase_file', [eb.val(file_id), eb.val(requestId)]).as('done'),
      )
      .executeTakeFirstOrThrow();
    if (done) erased++;
  }
  return erased;
}

export const privacyErasure: ErasureContribution<'privacy', Tx> = {
  module: 'privacy',
  async erase(tx, subjects) {
    const total: Record<string, number> = {
      'privacy.rights_request': 0,
      'privacy.request_task': 0,
      'privacy.request_message': 0,
      'privacy.legal_hold': 0,
      'app.file': 0,
    };
    for (const { partyId } of subjects) {
      const { counts } = await tx
        .selectNoFrom((eb) =>
          eb.fn<Record<string, number>>('privacy.erase_subject', [eb.val(partyId)]).as('counts'),
        )
        .executeTakeFirstOrThrow();
      for (const [table, count] of Object.entries(counts)) {
        total[table] = (total[table] ?? 0) + count;
      }
      total['app.file'] = (total['app.file'] ?? 0) + (await eraseFiles(tx, partyId));
    }
    return total;
  },
  async kept(tx, partyIds) {
    if (partyIds.length === 0) return [];
    const { count } = await privacyDb(tx)
      .selectFrom('privacy.rights_request')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('subject_person_id', 'in', [...partyIds])
      .executeTakeFirstOrThrow();
    // They go once closed for the tenant's own period, which the sweep knows and this does not.
    return Number(count) === 0
      ? []
      : [
          {
            basis: 'request_records',
            table: 'privacy.rights_request',
            count: Number(count),
            until: null,
          },
        ];
  },
};

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm's contribution to erasure (ADR 0016, ADR 0027): the party's interaction
// summaries, import cells and external ids, and everything written in any
// email logged against them or carrying their address (ADR 0062, ADR 0110),
// anonymised in place through
// crm.erase_subject(), the approved function, which refuses until the party
// is erased in this transaction's tenant. Those emails' attachments are then
// erased through app.erase_file(), under the running erasure request, or
// after a restore under the party's row in the erasure ledger. A party this
// tenant does not have is skipped, so nothing of another tenant is touched. It keeps ids, codes and times, deletes nothing, and runs
// whether or not crm is switched on.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';
import {
  addressToFind,
  fileErasureRequest,
  partyErasureTarget,
} from '@pixel-scientists/party/server';

import type { Tx } from './context.ts';
import { emailsNaming } from './emails-naming.ts';

const TABLES = [
  'crm.interaction',
  'crm.import_row',
  'crm.external_reference',
  'crm.logged_email',
] as const;

type Tables = {
  'crm.logged_email_party': {
    tenant_id: string;
    email_id: string;
    party_id: string;
    role: string;
  };
  'crm.logged_email_file': { email_id: string; file_id: string | null; position: number };
};

/** Erases the stored attachments of every email logged against the parties. */
async function eraseAttachments(tx: Tx, partyIds: readonly string[]): Promise<number> {
  const files = await tx
    .$extendTables<Tables>()
    .selectFrom('crm.logged_email_file as f')
    .select('f.file_id')
    .where('f.file_id', 'is not', null)
    .where('f.email_id', 'in', (eb) =>
      eb.selectFrom('crm.logged_email_party').select('email_id').where('party_id', 'in', partyIds),
    )
    .orderBy('f.email_id')
    .orderBy('f.position')
    .execute();
  if (files.length === 0) return 0;
  const requestId = await fileErasureRequest(tx, partyIds);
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

export const crmErasure: ErasureContribution<'crm', Tx> = {
  module: 'crm',
  // Somebody added to the records after an email was kept is in it, and has no link to it yet.
  // Nobody who works for the funder, or did, is linked: the emails are about whom they wrote to.
  async link(tx, subjects) {
    const db = tx.$extendTables<Tables>();
    for (const subject of subjects) {
      const { partyId } = subject;
      const address = await addressToFind(tx, subject);
      if (address === null) continue;
      const found = await emailsNaming(tx, partyId, address);
      if (found.length === 0) continue;
      await db
        .insertInto('crm.logged_email_party')
        .values((eb) =>
          found.map(({ id, role }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            email_id: id,
            party_id: partyId,
            role,
          })),
        )
        .execute();
    }
  },
  async erase(tx, subjects) {
    const total: Record<string, number> = Object.fromEntries(TABLES.map((table) => [table, 0]));
    const erased: string[] = [];
    for (const { partyId } of subjects) {
      if ((await partyErasureTarget(tx, partyId)) === null) continue;
      erased.push(partyId);
      const { counts } = await tx
        .selectNoFrom((eb) =>
          eb.fn<Record<string, number>>('crm.erase_subject', [eb.val(partyId)]).as('counts'),
        )
        .executeTakeFirstOrThrow();
      for (const table of TABLES) total[table] = (total[table] ?? 0) + (counts[table] ?? 0);
    }
    if (erased.length > 0) {
      const files = await eraseAttachments(tx, erased);
      if (files > 0) total['app.file'] = files;
    }
    return total;
  },
};

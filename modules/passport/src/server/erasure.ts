// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport module's contribution to erasure (ADR 0016, ADR 0084): an
// erased person's name on each side of a share. What the organisation sent,
// and the copy a funder holds and has matched to a person on its own
// records, are fixed otherwise, so the row stays and says what they did
// and nobody's name. Each tenant erases its own: an erasure here never
// reaches the other side of a share.
//
// When a funder erases an organisation, the copy it holds loses how to reach
// the organisation, its bank details, its answers to extra questions and the
// name of everybody in it, matched or not. What the organisation does and
// its figures stay, as its name does on the shared record. A request it has
// not answered is cancelled, so nothing more comes.
//
// It runs as the erasure job, after the party module's contribution. The
// database lets each go only for a person or an organisation that
// party.is_erased() calls erased in this tenant (migration 0554). A repeat clears nothing further.

import type { ErasureContribution } from '@pixel-scientists/domain/platform/subject-access';

import { storedContent } from './content.ts';
import { passportDb, type Tx } from './context.ts';

const tables = ['passport.share_person', 'passport.received_person'] as const;

async function isErased(tx: Tx, partyId: string): Promise<boolean> {
  const { erased } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.cast<string>(eb.val(partyId), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

/** An erased organisation's requests and copies. Returns how many rows of each lost something. */
async function eraseOrganisation(tx: Tx, organisationId: string) {
  const db = passportDb(tx);
  const cancelled = await db
    .updateTable('passport.profile_request')
    .set({ status: 'cancelled', token_hash: null, token_expires_at: null })
    .where('organisation_id', '=', organisationId)
    .where('status', '=', 'open')
    .returning('id')
    .execute();
  const copies = await db
    .selectFrom('passport.received_profile as p')
    .innerJoin('passport.profile_request as r', 'r.id', 'p.request_id')
    .select(['p.id', 'p.shared_content'])
    .where('r.organisation_id', '=', organisationId)
    .execute();
  let profiles = 0;
  let names = 0;
  for (const copy of copies) {
    const content = storedContent(copy.shared_content);
    if (content.contact !== null || content.bank !== null || content.extraDetails !== null) {
      await db
        .updateTable('passport.received_profile')
        .set({
          shared_content: JSON.stringify({
            ...content,
            contact: null,
            bank: null,
            extraDetails: null,
          }),
        })
        .where('id', '=', copy.id)
        .execute();
      profiles += 1;
    }
    const people = await db
      .updateTable('passport.received_person')
      .set({ name: null })
      .where('received_id', '=', copy.id)
      .where('name', 'is not', null)
      .returning('id')
      .execute();
    names += people.length;
  }
  return { requests: cancelled.length, profiles, names };
}

export const passportErasure: ErasureContribution<'passport', Tx> = {
  module: 'passport',
  async erase(tx, subjects) {
    const cleared = {
      'passport.share_person': 0,
      'passport.received_person': 0,
      'passport.profile_request': 0,
      'passport.received_profile': 0,
    };
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      for (const table of tables) {
        const rows = await passportDb(tx)
          .updateTable(table)
          .set({ name: null })
          .where('person_id', '=', partyId)
          .where('name', 'is not', null)
          .returning('id')
          .execute();
        cleared[table] += rows.length;
      }
      const { requests, profiles, names } = await eraseOrganisation(tx, partyId);
      cleared['passport.profile_request'] += requests;
      cleared['passport.received_profile'] += profiles;
      cleared['passport.received_person'] += names;
    }
    return cleared;
  },
};

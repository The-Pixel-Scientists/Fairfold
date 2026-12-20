// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm's part of a merge (ADR 0025), run in the merge's own transaction like
// every module's, whether or not crm is switched on for the tenant. The
// loser's list memberships, interactions, external references, relationships,
// the tasks on it and the emails logged against it (ADR 0062) move to the
// survivor. An email the survivor is already on keeps the loser's link and
// timeline item where they are, as an event-fed interaction does. A list the
// survivor is already on keeps only the survivor's membership, and the merge
// records the list so that undoing it adds the loser back; and and an event-fed interaction the survivor already has stays on
// the loser, since no app role may delete an interaction and the unique key
// refuses a second one. Merge records are never touched: they keep the ids
// they were written with. The merge's deciding member and the tenant are the
// transaction's, so neither is an argument.

import {
  restoreIds,
  restoreResult,
  type RepointInput,
  type RepointParty,
  type RepointResult,
  type RepointRow,
  type RestoreInput,
} from '@pixel-scientists/party/contracts';

import { crmDb, type Tx } from './context.ts';

const moved = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

async function repoint(tx: Tx, { loserId, survivorId }: RepointInput): Promise<RepointResult> {
  const db = crmDb(tx);

  const shared = await db
    .deleteFrom('crm.list_member')
    .where('party_id', '=', loserId)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('crm.list_member as kept')
          .select('kept.id')
          .whereRef('kept.list_id', '=', 'crm.list_member.list_id')
          .where('kept.party_id', '=', survivorId),
      ),
    )
    .returning('list_id')
    .execute();
  const members = await db
    .updateTable('crm.list_member')
    .set({ party_id: survivorId })
    .where('party_id', '=', loserId)
    .returning('id')
    .execute();

  const interactions = await db
    .updateTable('crm.interaction')
    .set({ party_id: survivorId })
    .where('party_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('crm.interaction as kept')
            .select('kept.id')
            .where('kept.party_id', '=', survivorId)
            .whereRef('kept.source_module', '=', 'crm.interaction.source_module')
            .whereRef('kept.source_entity_type', '=', 'crm.interaction.source_entity_type')
            .whereRef('kept.source_entity_id', '=', 'crm.interaction.source_entity_id')
            .whereRef('kept.kind', '=', 'crm.interaction.kind'),
        ),
      ),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('crm.interaction as kept')
            .select('kept.id')
            .where('kept.party_id', '=', survivorId)
            .whereRef('kept.logged_email_id', '=', 'crm.interaction.logged_email_id'),
        ),
      ),
    )
    .returning('id')
    .execute();

  const emails = await db
    .updateTable('crm.logged_email_party')
    .set({ party_id: survivorId })
    .where('party_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('crm.logged_email_party as kept')
            .select('kept.id')
            .where('kept.party_id', '=', survivorId)
            .whereRef('kept.email_id', '=', 'crm.logged_email_party.email_id'),
        ),
      ),
    )
    .returning('id')
    .execute();

  const references = await db
    .updateTable('crm.external_reference')
    .set({ party_id: survivorId })
    .where('party_id', '=', loserId)
    .returning('id')
    .execute();

  // A relationship moves to the survivor unless it would then join the survivor to itself, or
  // the survivor already holds the same open link: those stay on the loser, as no app role may
  // delete a relationship.
  const relationships = [];
  for (const end of ['from_party_id', 'to_party_id'] as const) {
    const other = end === 'from_party_id' ? 'to_party_id' : 'from_party_id';
    const rows = await db
      .updateTable('crm.relationship')
      .set({ [end]: survivorId })
      .where(end, '=', loserId)
      .where(other, '<>', survivorId)
      .where((eb) =>
        eb.or([
          eb('crm.relationship.ends_on', 'is not', null),
          eb.not(
            eb.exists(
              eb
                .selectFrom('crm.relationship as kept')
                .select('kept.id')
                .where(`kept.${end}`, '=', survivorId)
                .whereRef(`kept.${other}`, '=', `crm.relationship.${other}`)
                .whereRef('kept.kind', '=', 'crm.relationship.kind')
                .where((inner) =>
                  inner.or([
                    inner.and([
                      inner('kept.custom_kind_id', 'is', null),
                      inner('crm.relationship.custom_kind_id', 'is', null),
                    ]),
                    inner('kept.custom_kind_id', '=', inner.ref('crm.relationship.custom_kind_id')),
                  ]),
                )
                .where('kept.ends_on', 'is', null),
            ),
          ),
        ]),
      )
      .returning('id')
      .execute();
    relationships.push(...rows);
  }

  // Tasks on the organisation go with it (issue 179).
  const tasks = await db
    .updateTable('crm.organisation_task')
    .set({ organisation_id: survivorId })
    .where('organisation_id', '=', loserId)
    .returning('id')
    .execute();

  return {
    ok: true,
    rows: [
      ...moved('crm.list_member', members),
      // The loser's membership of a list the survivor was already on, which the merge removed.
      ...shared.map(({ list_id }): RepointRow => ({
        table: 'crm.list',
        rowId: list_id,
        change: 'link_ended',
      })),
      ...moved('crm.interaction', interactions),
      ...moved('crm.external_reference', references),
      ...moved('crm.logged_email_party', emails),
      ...moved('crm.relationship', relationships),
      ...moved('crm.organisation_task', tasks),
    ],
  };
}

/**
 * An unmerge moves back the rows the merge moved that still name the
 * survivor. A membership the merge removed, because the survivor was on the
 * list already, is added again for the loser, by the member undoing the
 * merge; the survivor's own stays.
 */
async function restore(
  tx: Tx,
  { loserId, survivorId, rows, membershipId }: RestoreInput,
): Promise<RepointResult> {
  const ended = rows.filter(({ table, change }) => table === 'crm.list' && change === 'link_ended');
  const ids = restoreIds(
    rows.filter((row) => !ended.includes(row)),
    [
      'crm.list_member',
      'crm.interaction',
      'crm.external_reference',
      'crm.logged_email_party',
      'crm.relationship',
      'crm.organisation_task',
    ],
  );
  if (ids === null) return { ok: false, conflict: 'module_refused' };
  const db = crmDb(tx);
  let moved = 0;
  if (ended.length > 0) {
    if (membershipId === undefined) return { ok: false, conflict: 'module_refused' };
    await db
      .insertInto('crm.list_member')
      .values((eb) =>
        ended.map(({ rowId }) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          list_id: rowId,
          party_id: loserId,
          added_by: membershipId,
        })),
      )
      .onConflict((conflict) => conflict.columns(['tenant_id', 'list_id', 'party_id']).doNothing())
      .execute();
    // A membership someone has added again since counts as back.
    moved += ended.length;
  }
  if (ids['crm.list_member'].length > 0) {
    const back = await db
      .updateTable('crm.list_member')
      .set({ party_id: loserId })
      .where('id', 'in', ids['crm.list_member'])
      .where('party_id', '=', survivorId)
      .returning('id')
      .execute();
    moved += back.length;
  }
  if (ids['crm.interaction'].length > 0) {
    const back = await db
      .updateTable('crm.interaction')
      .set({ party_id: loserId })
      .where('id', 'in', ids['crm.interaction'])
      .where('party_id', '=', survivorId)
      .returning('id')
      .execute();
    moved += back.length;
  }
  if (ids['crm.external_reference'].length > 0) {
    const back = await db
      .updateTable('crm.external_reference')
      .set({ party_id: loserId })
      .where('id', 'in', ids['crm.external_reference'])
      .where('party_id', '=', survivorId)
      .returning('id')
      .execute();
    moved += back.length;
  }
  if (ids['crm.logged_email_party'].length > 0) {
    const back = await db
      .updateTable('crm.logged_email_party')
      .set({ party_id: loserId })
      .where('id', 'in', ids['crm.logged_email_party'])
      .where('party_id', '=', survivorId)
      .returning('id')
      .execute();
    moved += back.length;
  }
  if (ids['crm.relationship'].length > 0) {
    for (const end of ['from_party_id', 'to_party_id'] as const) {
      const back = await db
        .updateTable('crm.relationship')
        .set({ [end]: loserId })
        .where('id', 'in', ids['crm.relationship'])
        .where(end, '=', survivorId)
        .returning('id')
        .execute();
      moved += back.length;
    }
  }
  if (ids['crm.organisation_task'].length > 0) {
    const back = await db
      .updateTable('crm.organisation_task')
      .set({ organisation_id: loserId })
      .where('id', 'in', ids['crm.organisation_task'])
      .where('organisation_id', '=', survivorId)
      .returning('id')
      .execute();
    moved += back.length;
  }
  return restoreResult(rows, moved);
}

/** crm's entry in the registry the merge executor runs. */
export const crmRepoint: RepointParty<Tx> = { module: 'crm', repoint, restore };

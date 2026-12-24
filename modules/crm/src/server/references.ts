// SPDX-License-Identifier: AGPL-3.0-or-later
//
// External references (ADR 0008, ADR 0017): the id an organisation or person
// has in another system. A reference is a pointer only and never changes the
// party. The party is checked through party's read contract in the caller's
// tenant, so another tenant's party reads as not found; a merged or erased
// party takes no new reference. Each change writes its audit event with ids
// and the system only: the external id and address are personal, so the log
// names the fields and holds no value. Listing them is a sensitive read and
// writes `crm.party.viewed`, as the party's record does.

import { crmMessages, orcidUrl } from '../contracts/index.ts';
import type {
  ExternalReference,
  ExternalReferenceInput,
  ExternalReferenceMatch,
} from '../contracts/index.ts';
import { crmDb, iso, isTaken, type Args, type CrmDependencies, type Tx } from './context.ts';

const taken = 'This system and id are already recorded on a record. Check the id.';

const COLUMNS = ['r.id', 'r.system', 'r.external_id', 'r.url', 'r.created_at'] as const;

/** References with the funder's name for their system. */
export const selectReferences = (tx: Tx) =>
  crmDb(tx)
    .selectFrom('crm.external_reference as r')
    .leftJoin('app.import_source as s', 's.id', 'r.source_id')
    .select(COLUMNS)
    .select('s.name as source');

/** The id of one of the funder's own systems by its name, in any case. */
async function sourceNamed(tx: Tx, name: string): Promise<string | undefined> {
  const row = await crmDb(tx)
    .selectFrom('app.import_source')
    .select('id')
    .where((eb) => eb(eb.fn<string>('lower', ['name']), '=', name.toLowerCase()))
    .executeTakeFirst();
  return row?.id;
}

export const toReference = (row: {
  id: string;
  system: string;
  source: string | null;
  external_id: string;
  url: string | null;
  created_at: Date;
}) =>
  ({
    id: row.id,
    system: row.system,
    source: row.source,
    externalId: row.external_id,
    url: row.url,
    addedAt: iso(row.created_at),
  }) as ExternalReference;

export function referenceHandlers(deps: CrmDependencies) {
  async function party(tx: Tx, partyId: string, statuses: readonly string[]): Promise<void> {
    const [found] = await deps.parties.facts(tx, [partyId]);
    if (found === undefined || !statuses.includes(found.status)) throw deps.notFound();
  }

  async function listExternalReferences({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string } }>): Promise<{
    references: ExternalReference[];
    sources: string[];
  }> {
    const { partyId } = input.params;
    await party(tx, partyId, ['active', 'archived', 'merged']);
    await context.audit.read({
      action: 'crm.party.viewed',
      entityId: partyId,
      subjectPartyId: partyId,
    });
    const rows = await selectReferences(tx)
      .where('r.party_id', '=', partyId)
      .orderBy('r.created_at')
      .orderBy('r.id')
      .execute();
    const sources = await crmDb(tx)
      .selectFrom('app.import_source')
      .select('name')
      .orderBy('name')
      .execute();
    return { references: rows.map(toReference), sources: sources.map(({ name }) => name) };
  }

  /** Our id for the record that holds the reference. It names no one, so it is not a read of a person. */
  async function findByExternalReference({
    tx,
    input,
  }: Args<{
    body: {
      system: ExternalReference['system'];
      source?: string | undefined;
      externalId: string;
    };
  }>): Promise<ExternalReferenceMatch> {
    const { system, source, externalId } = input.body;
    const sourceId = source === undefined ? null : await sourceNamed(tx, source);
    if (sourceId === undefined) throw deps.refuse(400, crmMessages.referenceSourceUnknown);
    const row = await crmDb(tx)
      .selectFrom('crm.external_reference')
      .select('party_id')
      .where('system', '=', system)
      .where('source_id', 'is not distinct from', sourceId)
      .where('external_id', '=', externalId)
      .executeTakeFirst();
    if (row === undefined) return { match: null };
    const [found] = await deps.parties.facts(tx, [row.party_id]);
    return { match: found === undefined ? null : { partyId: row.party_id, kind: found.kind } };
  }

  async function addExternalReference({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string }; body: ExternalReferenceInput }>) {
    const { partyId } = input.params;
    const { system, externalId } = input.body;
    await party(tx, partyId, ['active', 'archived']);
    if (system === 'orcid') {
      const [found] = await deps.parties.facts(tx, [partyId]);
      if (found?.kind !== 'person') throw deps.refuse(400, crmMessages.orcidPeopleOnly);
    }
    // An ORCID iD's address is always its own page at orcid.org.
    const url = system === 'orcid' ? orcidUrl(externalId) : input.body.url;
    const sourceId =
      input.body.source === undefined ? null : await sourceNamed(tx, input.body.source);
    if (sourceId === undefined) throw deps.refuse(400, crmMessages.referenceSourceUnknown);
    let row;
    try {
      row = await crmDb(tx)
        .insertInto('crm.external_reference')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          party_id: partyId,
          system,
          source_id: sourceId,
          external_id: externalId,
          url: url ?? null,
          added_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, taken) : error;
    }
    await context.audit.record({
      action: 'crm.external_reference.added',
      entityId: row.id,
      subjectPartyId: partyId,
      changes: {
        'crm.external_reference.system': { after: system },
        'crm.external_reference.external_id': {},
        'crm.external_reference.url': {},
      },
    });
    return replayReference({ tx, id: row.id });
  }

  async function removeExternalReference({
    tx,
    context,
    input,
  }: Args<{ params: { partyId: string; referenceId: string } }>): Promise<undefined> {
    const { partyId, referenceId } = input.params;
    await party(tx, partyId, ['active', 'archived', 'merged']);
    const removed = await crmDb(tx)
      .deleteFrom('crm.external_reference')
      .where('id', '=', referenceId)
      .where('party_id', '=', partyId)
      .returning(['id', 'system'])
      .executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'crm.external_reference.removed',
      entityId: removed.id,
      subjectPartyId: partyId,
      changes: { 'crm.external_reference.system': { before: removed.system } },
    });
    return undefined;
  }

  /** A reference as it reads now: the answer to `addExternalReference`, and to its replay. */
  async function replayReference({ tx, id }: { tx: Tx; id: string }) {
    const row = await selectReferences(tx).where('r.id', '=', id).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toReference(row);
  }

  return {
    listExternalReferences,
    findByExternalReference,
    addExternalReference,
    removeExternalReference,
    replayReference,
  };
}

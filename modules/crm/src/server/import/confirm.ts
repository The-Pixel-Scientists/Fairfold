// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Confirming an import (ADR 0025, ADR 0010, ADR 0067; architecture rule 9).
// A named member confirms a checked job, behind step-up that the platform
// enforces from the route. One request creates a record for every new row and
// changes every record the file updates, through party's contract; a row like
// an existing record is skipped, added or used to update that record, as
// staff chose. A record that has changed since the check is left alone, so
// nobody's work is written over by a preview that had not seen it. It is all
// or nothing: any failure undoes every record and row update with the
// request's transaction. A row is confirmed once. Each record is audited by
// party's own actions with that record as the subject, naming the fields and
// no value; the job writes `crm.import.confirmed` with its id and counts only.
// An import never records consent, a contact preference or an account, never
// merges anyone and never sends.

import type { NewParty, PartyImportChange, PartyKind } from '@pixel-scientists/party/contracts';

import {
  REFERENCE_FIELD,
  type DuplicateRowChoice,
  type ImportResult,
  type ImportRowOutcome,
  type ReadImportConfirm,
} from '../../contracts/index.ts';
import {
  isTaken,
  type Args,
  type AuditChanges,
  type CrmDependencies,
  type Tx,
} from '../context.ts';
import { compare, comparedText, valuesOf } from './compare.ts';
import { importDb, importRules, partiesByReference, type ImportDependencies } from './context.ts';
import { statusOf } from './preview.ts';
import { readStored, type Cells } from './rows.ts';
import { readImport } from './start.ts';

const NOT_READY =
  'This import is not ready to confirm. Wait for the check to finish, or start a new import if it failed.';

const REFERENCE_TAKEN =
  'Another record was given one of these references while the import ran. Nothing was saved. Start the import again to check the file afresh.';

const fields = (table: string, columns: readonly string[]): AuditChanges =>
  Object.fromEntries(columns.map((column) => [`${table}.${column}`, {}]));

const ORGANISATION_FIELDS = [
  'name',
  'legal_form',
  'address_line1',
  'address_line2',
  'address_town',
  'address_postcode',
  'address_country_code',
  'website',
] as const;

/** The field ids a created record has, with no value. */
export function createdFields(party: NewParty): AuditChanges {
  if (party.kind === 'person') {
    return fields('party.person', [
      'given_name',
      'family_name',
      ...(party.input.email === null ? [] : ['email']),
      ...(party.input.phone === undefined ? [] : ['phone']),
    ]);
  }
  return {
    ...fields('party.organisation', ORGANISATION_FIELDS),
    ...(party.input.identifiers.length === 0
      ? {}
      : fields('party.organisation_identifier', ['scheme', 'identifier'])),
  };
}

export function confirmHandlers(deps: CrmDependencies, imports: ImportDependencies) {
  async function confirmImport({
    tx,
    context,
    input,
  }: Args<{
    params: { importId: string };
    body: ReadImportConfirm;
  }>): Promise<ImportResult> {
    const { importId } = input.params;
    const membershipId = context.membership.id;
    const db = importDb(tx);
    const job = await db
      .selectFrom('crm.import_job')
      .select(['target_kind', 'state', 'row_count', 'source_id', 'choices', 'dates'])
      .where('id', '=', importId)
      .executeTakeFirst();
    if (job === undefined) throw deps.notFound();
    if (job.state !== 'ready') throw deps.refuse(409, NOT_READY);
    const moved = await db
      .updateTable('crm.import_job')
      .set({ state: 'importing', confirmed_by: membershipId })
      .where('id', '=', importId)
      .where('state', '=', 'ready')
      .executeTakeFirst();
    if (Number(moved.numUpdatedRows) === 0) throw deps.refuse(409, NOT_READY);

    const rows = await db
      .selectFrom('crm.import_row')
      .select(['id', 'row_number', 'cells', 'errors', 'duplicate_party_id', 'matched_party_id'])
      .select(['changed_fields', 'compared'])
      .where('job_id', '=', importId)
      .where('outcome', 'is', null)
      .orderBy('row_number')
      .execute();
    const rules = await importRules(tx, job);
    const target: PartyKind = job.target_kind;
    const sourceId = job.source_id;
    const chosen = new Map(input.body.rows.map(({ row, choice }) => [row, choice]));
    const choiceFor = (row: number): DuplicateRowChoice => chosen.get(row) ?? input.body.duplicates;
    const referenceOf = (cells: Cells) => cells[REFERENCE_FIELD]?.trim() ?? '';
    // A reference given to a record since the check: that row is no longer new.
    const holders = await partiesByReference(
      tx,
      sourceId,
      rows.map(({ cells }) => referenceOf(cells as Cells)).filter((text) => text !== ''),
    );

    /** Keeps the row's reference on the record; false when the record holds it already. */
    async function keepReference(partyId: string, cells: Cells): Promise<boolean> {
      const reference = referenceOf(cells);
      if (sourceId === null || reference === '' || holders.get(reference) === partyId) return false;
      let id: string;
      try {
        ({ id } = await db
          .insertInto('crm.external_reference')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            party_id: partyId,
            system: 'other',
            source_id: sourceId,
            external_id: reference,
            added_by: membershipId,
          }))
          .returning('id')
          .executeTakeFirstOrThrow());
      } catch (error) {
        throw isTaken(error) ? deps.refuse(409, REFERENCE_TAKEN) : error;
      }
      await context.audit.record({
        action: 'crm.external_reference.added',
        entityId: id,
        subjectPartyId: partyId,
        changes: {
          'crm.external_reference.system': { after: 'other' },
          'crm.external_reference.source_id': { after: sourceId },
          'crm.external_reference.external_id': {},
        },
      });
      return true;
    }

    /** Makes a change through party and audits it. False when the record is merged or erased. */
    async function applyChange(change: PartyImportChange): Promise<boolean> {
      const outcome = await imports.parties.change(tx, change, { membershipId });
      if (outcome === 'closed') return false;
      if (outcome.updated.length > 0) {
        await context.audit.record({
          action: `party.${change.kind}.updated`,
          entityId: change.id,
          subjectPartyId: change.id,
          changes: Object.fromEntries(outcome.updated.map((field) => [`party.${field}`, {}])),
        });
      }
      if (outcome.identifierAdded) {
        await context.audit.record({
          action: 'party.identifier.added',
          entityId: change.id,
          subjectPartyId: change.id,
          changes: fields('party.organisation_identifier', ['scheme', 'identifier']),
        });
      }
      return true;
    }

    /** Updates the record a row matches, unless anyone has changed it since the check. */
    async function update(
      partyId: string,
      cells: Cells,
      compared: string | null,
      linking: boolean,
    ): Promise<ImportRowOutcome> {
      const record = await imports.parties.held(tx, target, partyId);
      if (
        record?.open !== true ||
        imports.digest(comparedText(importId, record)) !== compared ||
        (linking && holders.has(referenceOf(cells)))
      ) {
        return 'moved_on';
      }
      const read = readStored(target, cells, rules, valuesOf(record));
      // A field the funder has taken away since the check leaves nothing sure to write.
      if (read === null) return 'moved_on';
      const { change } = compare(cells, read, record, rules);
      if (change !== null && !(await applyChange(change))) return 'moved_on';
      const linked = linking && (await keepReference(partyId, cells));
      return change !== null ? 'changed' : linked ? 'linked' : 'left';
    }

    /** Adds the row's record, with its own fields and reference. */
    async function add(cells: Cells): Promise<string | null> {
      const read = readStored(target, cells, rules);
      if (read === null || holders.has(referenceOf(cells))) return null;
      const id = await imports.parties.create(tx, read.party, { membershipId });
      const own = Object.keys(read.own).length > 0;
      if (own) {
        await imports.parties.change(tx, { kind: target, id, own: read.own }, { membershipId });
      }
      await context.audit.record({
        action: `party.${target}.created`,
        entityId: id,
        subjectPartyId: id,
        changes: {
          ...createdFields(read.party),
          ...(own ? fields(`party.${target}`, ['custom']) : {}),
        },
      });
      await keepReference(id, cells);
      return id;
    }

    const counts = { added: 0, changed: 0, linked: 0, left: 0, moved_on: 0 };
    for (const row of rows) {
      const cells = row.cells as Cells;
      const status = statusOf(row);
      // A row whose person was erased since the check has no cells left.
      if (status === 'error' || Object.keys(cells).length === 0) continue;
      let outcome: ImportRowOutcome = 'left';
      let created: string | null = null;
      const choice = status === 'duplicate' ? choiceFor(row.row_number) : 'create';
      if (row.matched_party_id !== null) {
        if (holders.get(referenceOf(cells)) !== row.matched_party_id) {
          outcome = 'moved_on';
        } else if (status === 'change' && chosen.get(row.row_number) !== 'skip') {
          outcome = await update(row.matched_party_id, cells, row.compared, false);
        }
      } else if (choice === 'use' && row.duplicate_party_id !== null) {
        outcome = await update(row.duplicate_party_id, cells, row.compared, true);
      } else if (choice === 'create') {
        created = await add(cells);
        outcome = created === null ? 'moved_on' : 'added';
      }
      await db
        .updateTable('crm.import_row')
        .set({ outcome, created_party_id: created })
        .where('id', '=', row.id)
        .where('outcome', 'is', null)
        .execute();
      counts[outcome]++;
    }

    await db
      .updateTable('crm.import_job')
      .set({
        state: 'completed',
        created_count: counts.added,
        changed_count: counts.changed,
        linked_count: counts.linked,
      })
      .where('id', '=', importId)
      .execute();
    await context.audit.record({
      action: 'crm.import.confirmed',
      entityId: importId,
      changes: {
        'crm.import_job.row_count': { after: job.row_count },
        'crm.import_job.created_count': { after: counts.added },
        'crm.import_job.changed_count': { after: counts.changed },
        'crm.import_job.linked_count': { after: counts.linked },
      },
    });
    return importResult(tx, importId);
  }

  /** What a confirmed import came to, for the answer and its replay. */
  async function importResult(tx: Tx, importId: string): Promise<ImportResult> {
    const result = (await readImport(tx, importId))?.result;
    if (result === undefined || result === null) throw deps.notFound();
    return result;
  }

  return { confirmImport, importResult };
}

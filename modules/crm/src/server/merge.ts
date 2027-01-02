// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Merging two organisations or two people (ADR 0025, architecture rule 9).
// Only the named staff routes here reach party's executor; no job, event
// handler or timer does. The platform has already checked `crm.parties.merge`
// and the step-up window, and the deciding member is the session's.
//
// A preview runs the executor in a savepoint and always rolls it back, so it
// shows exactly the conflicts and counts a merge would have and changes
// nothing. A confirm builds that preview again, refuses a token that is not
// the one for it, then merges and writes the one `crm.merge_record`, all in
// the request's transaction: any failure undoes the whole merge. The record
// keeps the loser's earlier status and every row the merge changed, so a
// reversal moves exactly those back and writes an `unmerge` record. Nothing
// in an audit event, problem or log holds a name, email or field value.

import {
  valueHistoryFields,
  type MergeCounts,
  type MergeOutcome,
  type PartyKind,
  type ValueHistoryField,
} from '@pixel-scientists/party/contracts';

import {
  checkPreviewToken,
  crmMessages,
  makePreviewToken,
  mergeConflictMessages,
  unmergeConflictMessages,
  previewBasisText,
  type MergePreview,
  type MergeRecord,
  type PreviewBasis,
} from '../contracts/index.ts';
import {
  crmDb,
  iso,
  partyRequest,
  type Args,
  type CrmContext,
  type CrmDependencies,
  type Tx,
} from './context.ts';

export interface Choice {
  readonly loserId: string;
  readonly survivorId: string;
  readonly kind: PartyKind;
}

/** What a rehearsed merge writes to the audit log: nothing. */
const silent: CrmContext['audit'] = {
  record: () => Promise.resolve(),
  read: () => Promise.resolve(),
};

/** Thrown inside the savepoint of a rehearsal so that it is always undone. */
const REHEARSED = new Error('A rehearsed merge is always undone.');

const toRecord = (row: {
  id: string;
  kind: PartyKind;
  action: string;
  loser_id: string;
  survivor_id: string;
  reverses_id: string | null;
  repointed_counts: unknown;
  merged_by: string;
  merged_at: Date;
}): MergeRecord => ({
  id: row.id,
  kind: row.action === 'unmerge' ? 'unmerge' : 'merge',
  partyKind: row.kind,
  loserId: row.loser_id,
  survivorId: row.survivor_id,
  reverses: row.reverses_id,
  decidedAt: iso(row.merged_at),
  decidedBy: row.merged_by,
  counts: row.repointed_counts as MergeCounts,
});

const COLUMNS = [
  'id',
  'kind',
  'action',
  'loser_id',
  'survivor_id',
  'reverses_id',
  'repointed_counts',
  'merged_by',
  'merged_at',
] as const;

/** `module.table:count` for each table the merge changed, which the audit log keeps as a short list. */
const countLines = (counts: MergeCounts): string[] =>
  Object.values(counts).flatMap((tables) =>
    Object.entries(tables).map(([table, count]) => `${table}:${count}`),
  );

export function mergeHandlers(deps: CrmDependencies) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));

  /** The preview's basis: what the merge would do now, with nothing changed. */
  async function basisOf(tx: Tx, context: CrmContext, choice: Choice): Promise<PreviewBasis> {
    const { loserId, survivorId, kind } = choice;
    const found = await deps.parties.facts(tx, [loserId, survivorId]);
    if (found.length !== new Set([loserId, survivorId]).size) throw deps.notFound();
    const sameKind = found.every((party) => party.kind === kind);

    const fields: PreviewBasis['fields'][number][] = [];
    if (sameKind) {
      const loser = await deps.parties.values(tx, kind, loserId);
      const survivor = await deps.parties.values(tx, kind, survivorId);
      for (const [fieldId, owner] of Object.entries(valueHistoryFields)) {
        if (owner !== kind) continue;
        const id = fieldId as ValueHistoryField;
        fields.push({
          fieldId: id,
          loser: loser.get(id) ?? null,
          survivor: survivor.get(id) ?? null,
        });
      }
    }

    // Party decides whether a person's links are carried over.
    let linkRule: PreviewBasis['linkRule'] = 'none';
    const links: { relationshipId: string; personId: string; organisationId: string }[] = [];
    if (sameKind && kind === 'person' && loserId !== survivorId) {
      const carried = await deps.parties.carriedLinks(tx, loserId, survivorId);
      if (carried !== null) {
        linkRule = 'automatic';
        for (const link of carried) links.push({ ...link, personId: loserId });
      }
    }

    const rehearsal: { outcome?: MergeOutcome } = {};
    await deps.attempt(tx, async () => {
      rehearsal.outcome = await deps.merges.mergeParties(
        { ...partyRequest(tx, context), audit: silent },
        choice,
      );
      throw REHEARSED;
    });
    const settled = rehearsal.outcome;
    if (settled === undefined) throw new Error('The merge preview failed.');

    return {
      loserId,
      survivorId,
      kind,
      fields,
      conflicts: settled.merged ? [] : [settled.conflict],
      counts: settled.merged ? settled.counts : {},
      linkRule,
      links,
    };
  }

  const owner = ({ session, membership }: CrmContext) => ({
    tenantId: session.tenant,
    membershipId: membership.id,
  });

  async function previewMerge({
    tx,
    context,
    input,
  }: Args<{ body: Choice }>): Promise<MergePreview> {
    const { loserId, survivorId, kind } = input.body;
    const basis = await basisOf(tx, context, { loserId, survivorId, kind });
    // In the order of their ids, as a merge locks the two records: an audit
    // row holds its record against a merge, so two previews of one pair that
    // took them in different orders would each wait on the other for ever.
    for (const id of [loserId, survivorId].sort()) {
      await context.audit.read({ action: 'crm.merge.previewed', entityId: id, subjectPartyId: id });
    }
    return {
      ...basis,
      fields: [...basis.fields],
      conflicts: [...basis.conflicts],
      links: basis.links.map((link) => ({ ...link })) as MergePreview['links'],
      token: makePreviewToken(now(), owner(context), basis, deps.signPreview),
    };
  }

  async function confirmMerge({
    tx,
    context,
    input,
  }: Args<{
    body: Choice & { carryOver: readonly string[]; token: string };
  }>): Promise<MergeRecord> {
    const { loserId, survivorId, kind, carryOver, token } = input.body;
    if (carryOver.length > 0) {
      throw deps.refuse(
        400,
        'No contact links can be carried over in this merge. Confirm without choosing links.',
      );
    }
    const basis = await basisOf(tx, context, { loserId, survivorId, kind });
    if (!checkPreviewToken(token, now(), owner(context), basis, deps.signPreview)) {
      throw deps.refuse(409, crmMessages.previewToken);
    }
    const [conflict] = basis.conflicts;
    if (conflict !== undefined) throw deps.refuse(409, mergeConflictMessages[conflict]);

    const outcome = await deps.merges.mergeParties(partyRequest(tx, context), {
      loserId,
      survivorId,
      kind,
    });
    if (!outcome.merged) throw deps.refuse(409, mergeConflictMessages[outcome.conflict]);

    const row = await crmDb(tx)
      .insertInto('crm.merge_record')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind,
        action: 'merge',
        loser_id: loserId,
        survivor_id: survivorId,
        repointed_counts: outcome.counts,
        preview_hash: deps.digest(previewBasisText(basis)),
        loser_prior_status: outcome.loserStatus,
        merged_by: context.membership.id,
      }))
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    if (outcome.rows.length > 0) {
      await crmDb(tx)
        .insertInto('crm.merge_record_row')
        .values((eb) =>
          outcome.rows.map(({ module, table, rowId, change }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            merge_record_id: row.id,
            module,
            table_name: table,
            row_id: rowId,
            change,
          })),
        )
        .execute();
    }
    await context.audit.record({
      action: 'crm.merge.confirmed',
      entityId: row.id,
      subjectPartyId: loserId,
      changes: {
        'crm.merge_record.kind': { after: kind },
        'crm.merge_record.loser_id': { after: loserId },
        'crm.merge_record.survivor_id': { after: survivorId },
        'crm.merge_record.repointed_counts': { after: countLines(outcome.counts) },
      },
    });
    return toRecord(row);
  }

  /**
   * The rows of `merge` that an undo moves back: all it recorded, less any
   * that an earlier merge brought in and that merge's own undo, made after
   * this one, has already taken home. A later merge recorded those rows (and
   * the earlier loser, whose `merged_into` it moved), but they are no longer
   * its to move.
   */
  async function rowsToMoveBack(tx: Tx, merge: { id: string; merged_at: Date }) {
    const db = crmDb(tx);
    const taken = await db
      .selectFrom('crm.merge_record as e')
      .innerJoin('crm.merge_record as u', 'u.reverses_id', 'e.id')
      .select(['e.id', 'e.loser_id'])
      .where('e.action', '=', 'merge')
      .where('e.merged_at', '<', merge.merged_at)
      .where('u.merged_at', '>', merge.merged_at)
      .execute();
    const away = new Set(taken.map(({ loser_id }) => `party|party.party|${loser_id}`));
    if (taken.length > 0) {
      const theirs = await db
        .selectFrom('crm.merge_record_row')
        .select(['module', 'table_name', 'row_id'])
        .where(
          'merge_record_id',
          'in',
          taken.map(({ id }) => id),
        )
        .execute();
      for (const row of theirs) away.add(`${row.module}|${row.table_name}|${row.row_id}`);
    }
    const rows = await db
      .selectFrom('crm.merge_record_row')
      .select(['module', 'table_name', 'row_id', 'change'])
      .where('merge_record_id', '=', merge.id)
      .orderBy('id')
      .execute();
    return rows.filter((row) => !away.has(`${row.module}|${row.table_name}|${row.row_id}`));
  }

  /**
   * Undoes a merge, any merge not undone yet and made since its rows were
   * kept, and only once. The loser's rows go back to it from wherever later
   * merges carried them (the record its `merged_into` now names), and those
   * later merges stay as they are. Party's executor moves back exactly the
   * rows the merge recorded, or refuses and nothing changes.
   */
  async function reverseMerge({
    tx,
    context,
    input,
  }: Args<{ params: { mergeRecordId: string } }>): Promise<MergeRecord> {
    const db = crmDb(tx);
    const merge = await db
      .selectFrom('crm.merge_record')
      .select([...COLUMNS, 'loser_prior_status'])
      .where('id', '=', input.params.mergeRecordId)
      .executeTakeFirst();
    if (merge === undefined) throw deps.notFound();
    if (merge.action !== 'merge') throw deps.refuse(409, crmMessages.unmergeNotMerge);
    const undone = await db
      .selectFrom('crm.merge_record')
      .select('id')
      .where('reverses_id', '=', merge.id)
      .executeTakeFirst();
    if (undone !== undefined) throw deps.refuse(409, crmMessages.unmergeDone);
    const loserStatus = merge.loser_prior_status;
    if (loserStatus === null) throw deps.refuse(409, crmMessages.unmergeTooOld);

    // Where the loser's rows are now: its survivor, or whatever that was merged into since.
    const resolved = await deps.merges.resolveParty(partyRequest(tx, context), merge.loser_id);
    const holder = resolved?.reachedThroughMerge === true ? resolved.id : merge.survivor_id;
    const rows = await rowsToMoveBack(tx, merge);
    const outcome = await deps.merges.unmergeParties(partyRequest(tx, context), {
      loserId: merge.loser_id,
      survivorId: holder,
      kind: merge.kind,
      mergedAt: merge.merged_at,
      loserStatus,
      rows: rows.map((row) => ({
        module: row.module,
        table: row.table_name,
        rowId: row.row_id,
        change: row.change,
      })),
    });
    if (!outcome.unmerged) throw deps.refuse(409, unmergeConflictMessages[outcome.conflict]);

    const record = await db
      .insertInto('crm.merge_record')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind: merge.kind,
        action: 'unmerge',
        loser_id: merge.loser_id,
        survivor_id: merge.survivor_id,
        repointed_counts: outcome.counts,
        reverses_id: merge.id,
        merged_by: context.membership.id,
      }))
      .returning(COLUMNS)
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'crm.merge.reversed',
      entityId: record.id,
      subjectPartyId: merge.loser_id,
      changes: {
        'crm.merge_record.reverses_id': { after: merge.id },
        'crm.merge_record.loser_id': { after: merge.loser_id },
        'crm.merge_record.survivor_id': { after: merge.survivor_id },
        'crm.merge_record.repointed_counts': { after: countLines(outcome.counts) },
      },
    });
    return toRecord(record);
  }

  async function getMergeRecord({
    tx,
    input,
  }: Args<{ params: { mergeRecordId: string } }>): Promise<MergeRecord> {
    const row = await crmDb(tx)
      .selectFrom('crm.merge_record')
      .select(COLUMNS)
      .where('id', '=', input.params.mergeRecordId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toRecord(row);
  }

  async function listPartyMerges({
    tx,
    input,
  }: Args<{ params: { partyId: string } }>): Promise<{ records: MergeRecord[] }> {
    const { partyId } = input.params;
    const [party] = await deps.parties.facts(tx, [partyId]);
    if (party === undefined) throw deps.notFound();
    const rows = await crmDb(tx)
      .selectFrom('crm.merge_record')
      .select(COLUMNS)
      .where((eb) => eb.or([eb('loser_id', '=', partyId), eb('survivor_id', '=', partyId)]))
      .orderBy('merged_at', 'desc')
      .orderBy('id')
      .execute();
    return { records: rows.map(toRecord) };
  }

  return { previewMerge, confirmMerge, reverseMerge, getMergeRecord, listPartyMerges };
}

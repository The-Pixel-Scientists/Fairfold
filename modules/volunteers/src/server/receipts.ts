// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The receipts with an expense claim: added by the volunteer on the portal,
// or by a member for somebody who handed over paper. They change only until
// approval is asked for, as the claim's lines do. Each is scanned before it
// is stored (ADR 0047), and a member opening one is recorded.

import {
  fileRefusalMessages,
  MAX_FILE_BYTES,
  type FileType,
  type FileView,
} from '@pixel-scientists/domain/files';

import { MAX_RECEIPTS, receiptTypes } from '../contracts/index.ts';
import {
  helpers,
  iso,
  unique,
  volunteersDb,
  type Tx,
  type VolunteersContext,
  type VolunteersDependencies,
} from './context.ts';

/** The receipts with each claim, by claim id, the first added first, and none that is erased. */
export async function receiptsOf(
  tx: Tx,
  claimIds: readonly string[],
): Promise<ReadonlyMap<string, FileView[]>> {
  const found = new Map<string, FileView[]>();
  if (claimIds.length === 0) return found;
  const rows = await volunteersDb(tx)
    .selectFrom('volunteers.receipt as r')
    .innerJoin('app.file as f', 'f.id', 'r.file_id')
    .select(['r.claim_id', 'f.id', 'f.name', 'f.content_type', 'f.size_bytes', 'f.created_at'])
    .where('r.claim_id', 'in', unique(claimIds))
    .where('f.erased_at', 'is', null)
    .orderBy('f.created_at')
    .orderBy('f.id')
    .execute();
  for (const row of rows) {
    found.set(row.claim_id, [
      ...(found.get(row.claim_id) ?? []),
      {
        id: row.id,
        name: row.name,
        type: row.content_type as FileType,
        bytes: Number(row.size_bytes),
        uploadedAt: iso(row.created_at),
      },
    ]);
  }
  return found;
}

/** A claim the caller has been let into, held for change. */
interface HeldClaim {
  readonly id: string;
  readonly status: string;
}

export interface OnReceipt {
  readonly claimId: string;
  readonly fileId: string;
}

export function receiptRules(deps: VolunteersDependencies) {
  const { refuse } = helpers(deps);

  const open = ({ status }: HeldClaim) => {
    if (status !== 'claimed' && status !== 'returned') throw refuse('claimAsked');
  };

  async function add(
    tx: Tx,
    context: VolunteersContext,
    claim: HeldClaim,
    { name, bytes }: { readonly name: string; readonly bytes: Uint8Array },
  ): Promise<FileView> {
    open(claim);
    const held = (await receiptsOf(tx, [claim.id])).get(claim.id) ?? [];
    if (held.length >= MAX_RECEIPTS) throw refuse('receiptsFull');
    const result = await context.files.store({
      name,
      bytes,
      allowedTypes: receiptTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in result) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[result.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    const { id } = await volunteersDb(tx)
      .insertInto('volunteers.receipt')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        claim_id: claim.id,
        file_id: result.file.id,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'volunteers.receipt.added', entityId: id });
    return result.file;
  }

  async function find(tx: Tx, { claimId, fileId }: OnReceipt): Promise<string> {
    const row = await volunteersDb(tx)
      .selectFrom('volunteers.receipt')
      .select('id')
      .where('claim_id', '=', claimId)
      .where('file_id', '=', fileId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row.id;
  }

  async function remove(
    tx: Tx,
    context: VolunteersContext,
    claim: HeldClaim,
    fileId: string,
  ): Promise<undefined> {
    const id = await find(tx, { claimId: claim.id, fileId });
    open(claim);
    // Recorded first: whose claim it was is read from the row.
    await context.audit.record({ action: 'volunteers.receipt.removed', entityId: id });
    await volunteersDb(tx).deleteFrom('volunteers.receipt').where('id', '=', id).execute();
    return undefined;
  }

  async function send(
    tx: Tx,
    context: VolunteersContext,
    on: OnReceipt,
    options: { readonly audit: boolean },
  ) {
    await find(tx, on);
    return context.files.send(on.fileId, options);
  }

  /** A receipt already added, for an upload sent again with the same key. */
  async function again(tx: Tx, { claimId, fileId }: OnReceipt): Promise<FileView> {
    const file = (await receiptsOf(tx, [claimId])).get(claimId)?.find(({ id }) => id === fileId);
    if (file === undefined) throw deps.notFound();
    return file;
  }

  return { add, remove, send, again };
}

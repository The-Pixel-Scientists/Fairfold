// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files kept with a project, a purchase or a contract. Staff upload a file
// first: the file service checks its name, size and type, scans it and
// stores only a clean one, unlinked (ADR 0047). Keeping it then links it,
// and taking it out releases it (ADR 0030). A download is recorded.

import {
  fileRefusalMessages,
  fileTypes,
  MAX_FILE_BYTES,
  type FileView,
} from '@pixel-scientists/domain/files';

import {
  dcaMessages,
  dcaRefusals,
  type DocumentInput,
  type DocumentList,
  type ProjectDocument,
} from '../contracts/index.ts';
import {
  dcaDb,
  fieldProblem,
  iso,
  refusing,
  type Args,
  type DcaDependencies,
  type Tx,
} from './context.ts';

interface Home {
  readonly projectId?: string;
  readonly purchaseId?: string;
  readonly contractId?: string;
}

/** The documents of one place, newest first. A project's own are those with neither a purchase nor a contract. */
export async function readDocuments(
  deps: DcaDependencies,
  tx: Tx,
  home: Home,
): Promise<ProjectDocument[]> {
  let query = dcaDb(tx)
    .selectFrom('dca.document as d')
    .innerJoin('app.file as f', 'f.id', 'd.file_id')
    .where('f.erased_at', 'is', null);
  if (home.purchaseId !== undefined) query = query.where('d.purchase_id', '=', home.purchaseId);
  else if (home.contractId !== undefined) {
    query = query.where('d.contract_id', '=', home.contractId);
  } else {
    query = query
      .where('d.project_id', '=', home.projectId ?? '')
      .where('d.purchase_id', 'is', null)
      .where('d.contract_id', 'is', null);
  }
  const rows = await query
    .select([
      'd.id',
      'd.title',
      'd.file_id',
      'd.created_by',
      'd.created_at',
      'f.name',
      'f.size_bytes',
    ])
    .orderBy('d.created_at', 'desc')
    .orderBy('d.id')
    .execute();
  const names = await deps.memberNames(
    tx,
    rows.map((row) => row.created_by),
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    fileId: row.file_id,
    fileName: row.name,
    bytes: Number(row.size_bytes),
    addedBy: names.get(row.created_by) ?? null,
    addedAt: iso(row.created_at),
  }));
}

type Params = { readonly params: { readonly projectId: string } };
type DocumentParams = {
  readonly params: { readonly projectId: string; readonly documentId: string };
};

export function documentHandlers(deps: DcaDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, dcaRefusals);

  async function uploadActivityFile({
    context,
    input,
  }: Args<{ body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const stored = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in stored) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[stored.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    return stored.file;
  }

  /** The file a replayed upload stored, while it is still clean and kept. */
  async function replayActivityFile(tx: Tx, fileId: string): Promise<FileView | undefined> {
    const row = await dcaDb(tx)
      .selectFrom('app.file')
      .select(['id', 'name', 'content_type', 'size_bytes', 'created_at'])
      .where('id', '=', fileId)
      .where('scan_state', '=', 'clean')
      .where('erased_at', 'is', null)
      .executeTakeFirst();
    const type = fileTypes.find((candidate) => candidate === row?.content_type);
    if (row === undefined || type === undefined) return undefined;
    return {
      id: row.id,
      name: row.name,
      type,
      bytes: Number(row.size_bytes),
      uploadedAt: iso(row.created_at),
    };
  }

  const homeOf = (
    projectId: string,
    row: { purchaseId: string | null; contractId: string | null },
  ): Home => ({
    projectId,
    ...(row.purchaseId === null ? {} : { purchaseId: row.purchaseId }),
    ...(row.contractId === null ? {} : { contractId: row.contractId }),
  });

  async function readAfterAdding({
    tx,
    input,
  }: {
    tx: Tx;
    input: Params & { body: DocumentInput };
  }): Promise<DocumentList> {
    return {
      documents: await readDocuments(deps, tx, homeOf(input.params.projectId, input.body)),
    };
  }

  async function addProjectDocument({
    tx,
    context,
    input,
  }: Args<Params & { body: DocumentInput }>): Promise<DocumentList> {
    const { projectId } = input.params;
    const { fileId, title, purchaseId, contractId } = input.body;
    const db = dcaDb(tx);
    const project = await db
      .selectFrom('dca.project')
      .select('id')
      .where('id', '=', projectId)
      .executeTakeFirst();
    if (project === undefined) throw deps.notFound();
    for (const [table, id] of [
      ['dca.purchase', purchaseId],
      ['dca.contract', contractId],
    ] as const) {
      if (id === null) continue;
      const found = await db
        .selectFrom(table)
        .select('id')
        .where('id', '=', id)
        .where('project_id', '=', projectId)
        .executeTakeFirst();
      if (found === undefined) throw deps.notFound();
    }
    if ((await replayActivityFile(tx, fileId)) === undefined) {
      throw field('fileId', dcaMessages.document);
    }
    const { id } = await refused(() =>
      db
        .insertInto('dca.document')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          project_id: projectId,
          purchase_id: purchaseId,
          contract_id: contractId,
          file_id: fileId,
          title,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'dca.document.added',
      entityId: id,
      changes: {
        'dca.document.project_id': { after: projectId },
        'dca.document.file_id': { after: fileId },
      },
    });
    return readAfterAdding({ tx, input });
  }

  async function find(tx: Tx, { projectId, documentId }: DocumentParams['params']) {
    const row = await dcaDb(tx)
      .selectFrom('dca.document')
      .select(['id', 'file_id', 'purchase_id', 'contract_id'])
      .where('id', '=', documentId)
      .where('project_id', '=', projectId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function downloadProjectDocument({ tx, context, input }: Args<DocumentParams>) {
    const { file_id: fileId } = await find(tx, input.params);
    return context.files.send(fileId, { audit: true });
  }

  async function removeProjectDocument({
    tx,
    context,
    input,
  }: Args<DocumentParams>): Promise<DocumentList> {
    const { projectId, documentId } = input.params;
    const row = await find(tx, input.params);
    // Recorded first, while the audit log can still see whose document it is.
    await context.audit.record({
      action: 'dca.document.removed',
      entityId: documentId,
      changes: {
        'dca.document.project_id': { before: projectId },
        'dca.document.file_id': { before: row.file_id },
      },
    });
    await dcaDb(tx).deleteFrom('dca.document').where('id', '=', documentId).execute();
    return {
      documents: await readDocuments(
        deps,
        tx,
        homeOf(projectId, { purchaseId: row.purchase_id, contractId: row.contract_id }),
      ),
    };
  }

  return {
    uploadActivityFile,
    replayActivityFile,
    addProjectDocument,
    readAfterAdding,
    downloadProjectDocument,
    removeProjectDocument,
  };
}

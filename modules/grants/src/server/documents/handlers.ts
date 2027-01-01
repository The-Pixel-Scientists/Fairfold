// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Linked documents and historic files (#213), matched with their contracts
// in apps/api/src/modules.ts. A link's host is checked against the funder's
// list; a manifest row is matched to its record as it arrives, and a row
// sent again changes nothing; each file is scanned and stored on its own, so
// an import of any size stops and carries on. Audit events carry ids, hosts
// and counts: never an address's path, a label or a file's name.

import type { AuditChanges } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/grants';
import {
  fileRefusalMessages,
  fileTypes,
  MAX_FILE_BYTES,
  MAX_LARGE_FILE_BYTES,
  type FileRefusal,
  type FileView,
  type UploadPlan,
  type UploadRefusal,
} from '@pixel-scientists/domain/files';
import { organisationNames, organisationsByReference } from '@pixel-scientists/party/server';

import { applicantNames } from '../applicants.ts';
import {
  documentMessages,
  httpsHost,
  MAX_LISTED_HISTORIC_IMPORTS,
  onHost,
  WAITING_PAGE,
  type DocumentHosts,
  type DocumentLinkInput,
  type DocumentList,
  type DocumentRecord,
  type HistoricImport,
  type HistoricMatch,
  type HistoricRow,
  type HistoricRows,
  type HistoricState,
  type ManifestRow,
  type SavedDocumentHosts,
} from '../../contracts/index.ts';
import type { GrantsAuditAction } from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import type { AttachmentContext } from '../attachments/context.ts';
import { AUDIT_LIST } from '../changed-lines.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { hostsChanged, hostsOf, lockHosts } from './hosts.ts';

type Tables = Pick<
  DB,
  | 'grants.document_host'
  | 'grants.document_link'
  | 'grants.historic_import'
  | 'grants.historic_file'
  | 'grants.application'
  | 'grants.programme'
  | 'grants.round'
> & {
  'app.file': { id: string; size_bytes: string; name: string };
};

const db = (tx: Tx) => tx.$extendTables<Tables>();

export interface DocumentContext extends AttachmentContext {
  readonly audit: {
    record(event: {
      readonly action: GrantsAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
}

/** What an upload in parts is for (ADR 0065): it is stored against this row and no other. */
export const historicTarget = ({ documentId }: { readonly documentId: string }): string =>
  `grants.historic_file:${documentId}`;

export interface DocumentArgs<I> {
  readonly tx: Tx;
  readonly context: DocumentContext;
  readonly input: I;
}

const iso = (value: Date | string) => new Date(value).toISOString();
const isoDate = (value: Date | string | null) =>
  value === null
    ? null
    : typeof value === 'string'
      ? value.slice(0, 10)
      : new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()))
          .toISOString()
          .slice(0, 10);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RecordColumn = { programme_id?: string; application_id?: string; organisation_id?: string };

export function documentHandlers(deps: Pick<GrantsDependencies, 'notFound' | 'refuse'>) {
  /** The record a query or input names, checked to exist in the caller's tenant. */
  async function recordOf(tx: Tx, record: DocumentRecord): Promise<RecordColumn> {
    if (record.programme !== undefined) {
      const found = await db(tx)
        .selectFrom('grants.programme')
        .select('id')
        .where('id', '=', record.programme)
        .executeTakeFirst();
      if (found === undefined) throw deps.notFound();
      return { programme_id: found.id };
    }
    if (record.submission !== undefined) {
      const found = await db(tx)
        .selectFrom('grants.application')
        .select('id')
        .where('id', '=', record.submission)
        .where('status', '!=', 'draft')
        .executeTakeFirst();
      if (found === undefined) throw deps.notFound();
      return { application_id: found.id };
    }
    const id = record.organisation ?? '';
    if ((await organisationNames(tx, [id])).size === 0) throw deps.notFound();
    return { organisation_id: id };
  }

  async function listOf(tx: Tx, record: RecordColumn): Promise<DocumentList> {
    const [column, id] = Object.entries(record)[0] as [keyof RecordColumn, string];
    const links = await db(tx)
      .selectFrom('grants.document_link')
      .select(['id', 'url', 'host', 'label', 'created_by', 'created_at'])
      .where(column, '=', id)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .execute();
    const files =
      column === 'programme_id'
        ? []
        : await db(tx)
            .selectFrom('grants.historic_file as h')
            .innerJoin('grants.historic_import as i', 'i.id', 'h.import_id')
            .leftJoin('app.file as f', 'f.id', 'h.file_id')
            .select([
              'h.id',
              'h.file_name',
              'h.label',
              'h.document_on',
              'h.stored_at',
              'f.size_bytes',
              'i.title',
            ])
            .where(`h.${column}`, '=', id)
            .where('h.state', '=', 'stored')
            .orderBy('h.document_on', (order) => order.desc().nullsLast())
            .orderBy('h.row_number')
            .limit(5000)
            .execute();
    const names = await namesOf(
      tx,
      links.map((link) => link.created_by),
    );
    return {
      links: links.map((link) => ({
        id: link.id,
        url: link.url,
        host: link.host,
        label: link.label,
        addedBy: { membershipId: link.created_by, name: names.get(link.created_by) ?? null },
        addedAt: iso(link.created_at),
      })),
      files: files.map((file) => ({
        id: file.id,
        fileName: file.file_name,
        label: file.label,
        documentOn: isoDate(file.document_on),
        sizeBytes: file.size_bytes === null ? null : Number(file.size_bytes),
        storedAt: iso(file.stored_at ?? new Date()),
        importTitle: file.title,
      })),
      hosts: await hostsOf(tx),
    };
  }

  async function listDocuments({ tx, input }: DocumentArgs<{ query: DocumentRecord }>) {
    return listOf(tx, await recordOf(tx, input.query));
  }

  async function addDocumentLink({
    tx,
    context,
    input,
  }: DocumentArgs<{ body: DocumentLinkInput }>) {
    const { url, label } = input.body;
    const record = await recordOf(tx, input.body.record);
    const host = httpsHost(url);
    if (host === null) {
      throw deps.refuse(400, documentMessages.notHttps, [
        { field: 'url', message: documentMessages.notHttps },
      ]);
    }
    const hosts = await hostsOf(tx);
    if (hosts.length > 0 && !hosts.some((allowed) => onHost(host, allowed))) {
      const message = documentMessages.hostNotAllowed(hosts);
      throw deps.refuse(400, message, [{ field: 'url', message }]);
    }
    const row = await db(tx)
      .insertInto('grants.document_link')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...record,
        url,
        host,
        label,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.document.linked',
      entityId: row.id,
      changes: { 'grants.document_link.host': { after: host } },
    });
    return listOf(tx, record);
  }

  async function removeDocumentLink({
    tx,
    context,
    input,
  }: DocumentArgs<{ params: { linkId: string } }>) {
    const removed = await db(tx)
      .deleteFrom('grants.document_link')
      .where('id', '=', input.params.linkId)
      .returning(['id', 'host'])
      .executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'grants.document.unlinked',
      entityId: removed.id,
      changes: { 'grants.document_link.host': { before: removed.host } },
    });
    return undefined;
  }

  async function downloadHistoricFile({
    tx,
    context,
    input,
  }: DocumentArgs<{ params: { documentId: string } }>) {
    const row = await db(tx)
      .selectFrom('grants.historic_file')
      .select(['file_id', 'application_id'])
      .where('id', '=', input.params.documentId)
      .where('state', '=', 'stored')
      .executeTakeFirst();
    if (row?.file_id === null || row?.file_id === undefined) throw deps.notFound();
    return context.files.send(row.file_id, { audit: true });
  }

  const savedHosts = async (tx: Tx): Promise<SavedDocumentHosts> => ({
    hosts: await hostsOf(tx),
    updatedAt: (await hostsChanged(tx)).toISOString(),
  });

  const getDocumentHosts = ({ tx }: DocumentArgs<unknown>) => savedHosts(tx);

  async function setDocumentHosts({
    tx,
    context,
    input,
  }: DocumentArgs<{ body: DocumentHosts }>): Promise<SavedDocumentHosts> {
    await lockHosts(tx);
    const before = await hostsOf(tx);
    const after = [...new Set(input.body.hosts)].sort();
    const gone = before.filter((host) => !after.includes(host));
    const added = after.filter((host) => !before.includes(host));
    if (gone.length > 0 || added.length > 0) {
      // The whole list is written again, so that its newest row is when it last changed.
      await db(tx).deleteFrom('grants.document_host').execute();
      if (after.length > 0) {
        await db(tx)
          .insertInto('grants.document_host')
          .values((eb) =>
            after.map((host) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              host,
              created_by: context.membership.id,
            })),
          )
          .execute();
      }
      // A list in the log holds so many values, so of a longer one it says what came off and went on.
      const whole = before.length <= AUDIT_LIST && after.length <= AUDIT_LIST;
      const [was, is] = whole ? [before, after] : [gone, added];
      for (let from = 0; from < Math.max(was.length, is.length); from += AUDIT_LIST) {
        await context.audit.record({
          action: 'grants.document.hosts_set',
          entityId: context.membership.id,
          changes: {
            'grants.document_host.host': {
              before: was.slice(from, from + AUDIT_LIST),
              after: is.slice(from, from + AUDIT_LIST),
            },
          },
        });
      }
    }
    return savedHosts(tx);
  }

  async function summaries(tx: Tx, ids?: readonly string[]): Promise<HistoricImport[]> {
    let query = db(tx)
      .selectFrom('grants.historic_import')
      .select(['id', 'title', 'match_on', 'created_at', 'created_by'])
      .orderBy('created_at', 'desc')
      .orderBy('id');
    if (ids !== undefined) query = query.where('id', 'in', ids);
    // One more than a list holds, so the list can tell that it is cut short.
    const imports = await query.limit(MAX_LISTED_HISTORIC_IMPORTS + 1).execute();
    if (imports.length === 0) return [];
    const counts = await db(tx)
      .selectFrom('grants.historic_file')
      .select((eb) => ['import_id', 'state', eb.fn.countAll<string>().as('count')])
      .where(
        'import_id',
        'in',
        imports.map((item) => item.id),
      )
      .groupBy(['import_id', 'state'])
      .execute();
    const names = await namesOf(
      tx,
      imports.map((item) => item.created_by),
    );
    return imports.map((item) => {
      const of = (state: HistoricState) =>
        Number(counts.find((row) => row.import_id === item.id && row.state === state)?.count ?? 0);
      const tally = {
        unmatched: of('unmatched'),
        waiting: of('waiting'),
        stored: of('stored'),
        refused: of('refused'),
      };
      return {
        id: item.id,
        title: item.title,
        matchOn: item.match_on as HistoricMatch,
        createdAt: iso(item.created_at),
        createdBy: { membershipId: item.created_by, name: names.get(item.created_by) ?? null },
        rows: tally.unmatched + tally.waiting + tally.stored + tally.refused,
        counts: tally,
      };
    });
  }

  async function summaryOf(tx: Tx, id: string): Promise<HistoricImport> {
    const [found] = await summaries(tx, [id]);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function listHistoricImports({ tx }: DocumentArgs<unknown>) {
    const found = await summaries(tx);
    const imports = found.slice(0, MAX_LISTED_HISTORIC_IMPORTS);
    return { imports, ...(found.length > imports.length ? { truncated: true } : {}) };
  }

  async function startHistoricImport({
    tx,
    context,
    input,
  }: DocumentArgs<{ body: { title: string; matchOn: HistoricMatch } }>) {
    const row = await db(tx)
      .insertInto('grants.historic_import')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        title: input.body.title,
        match_on: input.body.matchOn,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.historic_import.started',
      entityId: row.id,
      changes: { 'grants.historic_import.match_on': { after: input.body.matchOn } },
    });
    return summaryOf(tx, row.id);
  }

  /** Application ids by reference: a Fairfold id, or the reference from the system it came from. */
  async function applicationsByReference(
    tx: Tx,
    references: readonly string[],
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const ids = [...new Set(references.filter((reference) => UUID.test(reference)))];
    const others = [...new Set(references.filter((reference) => !UUID.test(reference)))];
    if (ids.length > 0) {
      const rows = await db(tx)
        .selectFrom('grants.application')
        .select('id')
        .where(
          'id',
          'in',
          ids.map((id) => id.toLowerCase()),
        )
        .where('status', '!=', 'draft')
        .execute();
      const known = new Set(rows.map((row) => row.id));
      for (const id of ids) if (known.has(id.toLowerCase())) found.set(id, id.toLowerCase());
    }
    if (others.length > 0) {
      const rows = await db(tx)
        .selectFrom('grants.application')
        .select(['id', 'external_reference'])
        .where('external_reference', 'in', others)
        .execute();
      for (const row of rows) {
        if (row.external_reference !== null) found.set(row.external_reference, row.id);
      }
    }
    return found;
  }

  async function addManifestRows({
    tx,
    context,
    input,
  }: DocumentArgs<{ params: { importId: string }; body: { rows: readonly ManifestRow[] } }>) {
    const { importId } = input.params;
    const found = await db(tx)
      .selectFrom('grants.historic_import')
      .select(['id', 'match_on'])
      .where('id', '=', importId)
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const references = input.body.rows.map((row) => row.reference);
    const matched =
      found.match_on === 'application'
        ? await applicationsByReference(tx, references)
        : await organisationsByReference(tx, references);
    const column = found.match_on === 'application' ? 'application_id' : 'organisation_id';
    const values = [...new Map(input.body.rows.map((row) => [row.row, row])).values()].map(
      (row) => {
        const record = matched.get(row.reference) ?? null;
        return {
          import_id: importId,
          row_number: row.row,
          file_name: row.fileName,
          reference: row.reference,
          label: row.label,
          document_on: row.documentOn,
          application_id: column === 'application_id' ? record : null,
          organisation_id: column === 'organisation_id' ? record : null,
          state: record === null ? 'unmatched' : 'waiting',
        };
      },
    );
    const added = await db(tx)
      .insertInto('grants.historic_file')
      .values((eb) =>
        values.map((value) => ({
          ...value,
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
        })),
      )
      // A row sent before stays as it is, unless no record matched it: that
      // row has no file yet, and is read again, so a reference put right in
      // the manifest, or a record added since, is found.
      .onConflict((conflict) =>
        conflict
          .columns(['tenant_id', 'import_id', 'row_number'])
          .doUpdateSet((eb) => ({
            file_name: eb.ref('excluded.file_name'),
            reference: eb.ref('excluded.reference'),
            label: eb.ref('excluded.label'),
            document_on: eb.ref('excluded.document_on'),
            application_id: eb.ref('excluded.application_id'),
            organisation_id: eb.ref('excluded.organisation_id'),
            state: eb.ref('excluded.state'),
          }))
          .where('grants.historic_file.state', '=', 'unmatched')
          .where((eb) =>
            eb.or([
              eb(eb.ref('excluded.state'), '<>', 'unmatched'),
              eb(eb.ref('excluded.reference'), '<>', eb.ref('grants.historic_file.reference')),
              eb(eb.ref('excluded.file_name'), '<>', eb.ref('grants.historic_file.file_name')),
              eb(
                eb.ref('excluded.label'),
                'is distinct from',
                eb.ref('grants.historic_file.label'),
              ),
              eb(
                eb.ref('excluded.document_on'),
                'is distinct from',
                eb.ref('grants.historic_file.document_on'),
              ),
            ]),
          ),
      )
      .returning('id')
      .execute();
    if (added.length > 0) {
      await context.audit.record({
        action: 'grants.historic_import.rows_added',
        entityId: importId,
        changes: {
          'grants.historic_file.row_number': {
            after: [values[0]?.row_number ?? 0, values.at(-1)?.row_number ?? 0],
          },
        },
      });
    }
    return summaryOf(tx, importId);
  }

  async function rowsOf(
    tx: Tx,
    rows: readonly {
      id: string;
      row_number: number;
      file_name: string;
      reference: string;
      state: string;
      refusal: string | null;
      application_id: string | null;
      organisation_id: string | null;
    }[],
  ): Promise<HistoricRow[]> {
    const applicationIds = rows.flatMap((row) =>
      row.application_id === null ? [] : [row.application_id],
    );
    const applications =
      applicationIds.length === 0
        ? []
        : await db(tx)
            .selectFrom('grants.application as a')
            .innerJoin('grants.round as r', 'r.id', 'a.round_id')
            .select((eb) => [
              'a.id',
              eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
              'r.title',
            ])
            .where('a.id', 'in', applicationIds)
            .execute();
    const organisationIds = [
      ...rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id])),
      ...applications.map((application) => application.organisation_id),
    ];
    const names = await applicantNames(tx, organisationIds);
    return rows.map((row) => {
      const application = applications.find((item) => item.id === row.application_id);
      const record =
        application !== undefined
          ? {
              kind: 'application' as const,
              id: application.id,
              name: `${names.get(application.organisation_id) ?? ''}, ${application.title}`,
            }
          : row.organisation_id !== null
            ? {
                kind: 'organisation' as const,
                id: row.organisation_id,
                name: names.get(row.organisation_id) ?? '',
              }
            : null;
      return {
        id: row.id,
        row: row.row_number,
        fileName: row.file_name,
        reference: row.reference,
        state: row.state as HistoricState,
        refusal: row.refusal,
        record,
      };
    });
  }

  const rowColumns = [
    'id',
    'row_number',
    'file_name',
    'reference',
    'state',
    'refusal',
    'application_id',
    'organisation_id',
  ] as const;

  async function listHistoricRows({
    tx,
    input,
  }: DocumentArgs<{
    params: { importId: string };
    query: { state?: HistoricState; after?: number };
  }>): Promise<HistoricRows> {
    const summary = await summaryOf(tx, input.params.importId);
    let query = db(tx)
      .selectFrom('grants.historic_file')
      .select(rowColumns)
      .where('import_id', '=', summary.id)
      .where('row_number', '>', input.query.after ?? 0)
      .orderBy('row_number')
      .limit(WAITING_PAGE + 1);
    if (input.query.state !== undefined) query = query.where('state', '=', input.query.state);
    const rows = await query.execute();
    const page = rows.slice(0, WAITING_PAGE);
    return {
      import: summary,
      rows: await rowsOf(tx, page),
      next: rows.length > WAITING_PAGE ? (page.at(-1)?.row_number ?? null) : null,
    };
  }

  /** The manifest row waiting for a file, locked. */
  async function waitingRow(tx: Tx, documentId: string) {
    const before = await db(tx)
      .selectFrom('grants.historic_file')
      .select([...rowColumns, 'import_id'])
      .where('id', '=', documentId)
      .forUpdate()
      .executeTakeFirst();
    if (before === undefined) throw deps.notFound();
    if (before.state !== 'waiting' && before.state !== 'refused') {
      throw deps.refuse(409, documentMessages.notWaiting);
    }
    if (before.application_id === null && before.organisation_id === null) {
      throw deps.refuse(409, documentMessages.notWaiting);
    }
    return before;
  }

  function checkName(name: string, row: { readonly file_name: string }): void {
    if (name.normalize('NFC') !== row.file_name.normalize('NFC')) {
      throw deps.refuse(400, documentMessages.wrongName, [
        { field: 'body', message: documentMessages.wrongName },
      ]);
    }
  }

  /** Records what became of the file sent for a row. */
  async function settleRow(
    { tx, context }: Pick<DocumentArgs<never>, 'tx' | 'context'>,
    before: Awaited<ReturnType<typeof waitingRow>>,
    stored: { readonly file: FileView } | { readonly refusal: FileRefusal | UploadRefusal },
  ) {
    const after =
      'refusal' in stored
        ? await db(tx)
            .updateTable('grants.historic_file')
            .set({ state: 'refused', refusal: stored.refusal })
            .where('id', '=', before.id)
            .returning(rowColumns)
            .executeTakeFirstOrThrow()
        : await db(tx)
            .updateTable('grants.historic_file')
            .set((eb) => ({
              state: 'stored',
              refusal: null,
              file_id: stored.file.id,
              stored_by: context.membership.id,
              stored_at: eb.fn<Date>('now', []),
            }))
            .where('id', '=', before.id)
            .returning(rowColumns)
            .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'refusal' in stored ? 'grants.historic_file.refused' : 'grants.historic_file.stored',
      entityId: before.id,
      changes: {
        'grants.historic_file.state': { before: before.state, after: after.state },
        ...('refusal' in stored
          ? {}
          : { 'grants.historic_file.file_id': { after: stored.file.id } }),
      },
    });
    const [row] = await rowsOf(tx, [after]);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function uploadHistoricFile({
    tx,
    context,
    input,
  }: DocumentArgs<{ params: { documentId: string }; body: { name: string; bytes: Uint8Array } }>) {
    const before = await waitingRow(tx, input.params.documentId);
    checkName(input.body.name, before);
    const stored = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    return settleRow({ tx, context }, before, stored);
  }

  async function beginHistoricUpload({
    tx,
    context,
    input,
  }: DocumentArgs<{
    params: { documentId: string };
    body: { name: string; bytes: number };
  }>): Promise<UploadPlan> {
    const { name, bytes } = input.body;
    checkName(name, await waitingRow(tx, input.params.documentId));
    const begun = await context.files.uploads.begin({
      name,
      bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_LARGE_FILE_BYTES,
      target: historicTarget(input.params),
    });
    if ('refusal' in begun) {
      throw deps.refuse(400, fileRefusalMessages[begun.refusal]);
    }
    return begun.plan;
  }

  async function storeHistoricUpload({
    tx,
    context,
    input,
  }: DocumentArgs<{ params: { documentId: string; uploadId: string } }>) {
    const { uploadId, documentId } = input.params;
    const before = await waitingRow(tx, documentId);
    const stored = await context.files.uploads.take({
      uploadId,
      target: historicTarget({ documentId }),
      allowedTypes: fileTypes,
      maxBytes: MAX_LARGE_FILE_BYTES,
    });
    return settleRow({ tx, context }, before, stored);
  }

  return {
    beginHistoricUpload,
    storeHistoricUpload,
    listDocuments,
    addDocumentLink,
    removeDocumentLink,
    downloadHistoricFile,
    getDocumentHosts,
    setDocumentHosts,
    listHistoricImports,
    startHistoricImport,
    replayHistoricImport: (tx: Tx, id: string) => summaryOf(tx, id),
    addManifestRows,
    listHistoricRows,
    uploadHistoricFile,
  };
}

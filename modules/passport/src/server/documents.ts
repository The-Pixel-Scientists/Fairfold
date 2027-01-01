// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The profile's documents and the kinds they come in. A version is added
// and never changed, but for the day it runs out, which somebody can put
// right. The newest version is the one in use. What a document is called
// and when it runs out are in the audit log; what a note says is not.

import { LANGUAGE } from '@pixel-scientists/domain/platform';

import {
  defaultDocumentKinds,
  documentCodes,
  MAX_DOCUMENTS,
  MAX_KINDS,
  MAX_VERSIONS,
  passportMessages,
  passportRefusals,
  type DocumentInput,
  type DocumentKind,
  type DocumentKindInput,
  type DocumentKindUpdate,
  type DocumentState,
  type DocumentSummary,
  type DocumentUpdate,
  type DocumentVersionInput,
  type ProfileDocument,
} from '../contracts/index.ts';
import {
  addDays,
  addMonths,
  blank,
  changesBetween,
  fieldProblem,
  iso,
  passportDb,
  type Args,
  type PassportDependencies,
  type Tx,
} from './context.ts';
import { fileReady, fileViews } from './files.ts';

type KindRow = {
  id: string;
  code: string | null;
  name: string;
  guidance: string | null;
  needed: boolean;
  lasts_months: number | null;
  remind_days: number;
  archived_at: Date | null;
  updated_at: Date;
};

const kindColumns = [
  'id',
  'code',
  'name',
  'guidance',
  'needed',
  'lasts_months',
  'remind_days',
  'archived_at',
  'updated_at',
] as const;

const knownCode = (code: string | null): DocumentKind['code'] =>
  documentCodes.find((known) => known === code) ?? null;

const toKind = (row: KindRow): DocumentKind => ({
  id: row.id,
  code: knownCode(row.code),
  name: row.name,
  guidance: row.guidance,
  needed: row.needed,
  lastsMonths: row.lasts_months,
  remindDays: row.remind_days,
  archived: row.archived_at !== null,
  updatedAt: iso(row.updated_at),
});

/** The kinds in the organisation's order, archived ones last. */
export async function readKinds(tx: Tx): Promise<DocumentKind[]> {
  const rows = await passportDb(tx)
    .selectFrom('passport.document_kind')
    .select(kindColumns)
    .orderBy((eb) => eb('archived_at', 'is not', null))
    .orderBy('position')
    .orderBy('name')
    .execute();
  return rows.map(toKind);
}

/** Gives a new profile the usual kinds of document, which are the organisation's to change from then on. */
export async function addDefaultKinds(tx: Tx, membershipId: string): Promise<void> {
  await passportDb(tx)
    .insertInto('passport.document_kind')
    .values((eb) =>
      defaultDocumentKinds.map(({ code, name, needed, lastsMonths }, position) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        code,
        name,
        needed,
        lasts_months: lastsMonths,
        position,
        created_by: membershipId,
        updated_by: membershipId,
      })),
    )
    .onConflict((oc) => oc.columns(['tenant_id', 'code']).doNothing())
    .execute();
}

/** How a version that runs out on `expiresOn` stands on `today`. */
export function stateOn(
  today: string,
  expiresOn: string | null,
  remindDays: number,
): DocumentState {
  if (expiresOn === null) return 'current';
  if (expiresOn < today) return 'run_out';
  return expiresOn <= addDays(today, remindDays) ? 'running_out' : 'current';
}

/** Documents with the version in use, by kind and then title. */
export async function readDocuments(
  tx: Tx,
  today: string,
  documentId?: string,
): Promise<DocumentSummary[]> {
  let query = passportDb(tx)
    .selectFrom('passport.document as d')
    .innerJoin('passport.document_kind as k', 'k.id', 'd.kind_id')
    .innerJoin('passport.document_version as v', 'v.document_id', 'd.id')
    .distinctOn('d.id')
    .select((eb) => [
      'd.id',
      'd.kind_id',
      'k.name as kind_name',
      'k.position',
      'k.remind_days',
      'd.title',
      'd.archived_at',
      'v.id as version_id',
      'v.number',
      eb.cast<string | null>('v.approved_on', 'text').as('approved_on'),
      eb.cast<string | null>('v.expires_on', 'text').as('expires_on'),
    ])
    .orderBy('d.id')
    .orderBy('v.number', 'desc');
  if (documentId !== undefined) query = query.where('d.id', '=', documentId);
  const rows = await query.execute();
  return rows
    .sort(
      (a, b) =>
        a.position - b.position ||
        a.kind_name.localeCompare(b.kind_name, LANGUAGE) ||
        a.title.localeCompare(b.title, LANGUAGE),
    )
    .map((row) => ({
      id: row.id,
      kindId: row.kind_id,
      kindName: row.kind_name,
      title: row.title,
      archived: row.archived_at !== null,
      versionId: row.version_id,
      number: row.number,
      approvedOn: row.approved_on,
      expiresOn: row.expires_on,
      state: stateOn(today, row.expires_on, row.remind_days),
    }));
}

/** The file of one of a document's versions, or null when there is no such version. */
export async function versionFile(
  tx: Tx,
  documentId: string,
  versionId: string,
): Promise<string | null> {
  const row = await passportDb(tx)
    .selectFrom('passport.document_version')
    .select('file_id')
    .where('id', '=', versionId)
    .where('document_id', '=', documentId)
    .executeTakeFirst();
  return row?.file_id ?? null;
}

/** The most funders a document's page names. */
const MOST_SHARED = 100;

export interface DocumentParams {
  readonly params: { readonly documentId: string };
}

export function documentHandlers(deps: PassportDependencies) {
  const field = fieldProblem(deps);

  async function openKind(tx: Tx, kindId: string): Promise<KindRow> {
    const kind = await passportDb(tx)
      .selectFrom('passport.document_kind')
      .select(kindColumns)
      .where('id', '=', kindId)
      .executeTakeFirst();
    if (kind === undefined) throw field('kindId', passportMessages.kind);
    if (kind.archived_at !== null) throw deps.refuse(409, passportRefusals.kindArchived);
    return kind;
  }

  async function readDocument(tx: Tx, documentId: string): Promise<ProfileDocument> {
    const [summary] = await readDocuments(tx, await deps.today(tx), documentId);
    if (summary === undefined) throw deps.notFound();
    const db = passportDb(tx);
    const { updated_at } = await db
      .selectFrom('passport.document')
      .select('updated_at')
      .where('id', '=', documentId)
      .executeTakeFirstOrThrow();
    const versions = await db
      .selectFrom('passport.document_version')
      .select((eb) => [
        'id',
        'number',
        'file_id',
        eb.cast<string | null>('approved_on', 'text').as('approved_on'),
        eb.cast<string | null>('expires_on', 'text').as('expires_on'),
        'note',
        'created_by',
        'created_at',
        'updated_at',
      ])
      .where('document_id', '=', documentId)
      .orderBy('number', 'desc')
      .execute();
    const shared = await db
      .selectFrom('passport.share_document as d')
      .innerJoin('passport.share as s', 's.id', 'd.share_id')
      .innerJoin('passport.funder_connection as c', 'c.id', 's.connection_id')
      .innerJoin('passport.document_version as v', 'v.id', 'd.version_id')
      .select(['s.id', 'c.funder_name', 'v.number', 's.decided_at', 's.opened_at'])
      .where('d.document_id', '=', documentId)
      .where('s.status', '=', 'approved')
      .orderBy('s.decided_at', 'desc')
      .limit(MOST_SHARED)
      .execute();
    const files = await fileViews(
      tx,
      versions.map(({ file_id }) => file_id),
    );
    const members = await deps.members(tx, [
      ...new Set(versions.map(({ created_by }) => created_by)),
    ]);
    return {
      ...summary,
      updatedAt: iso(updated_at),
      versions: versions.map((row) => ({
        id: row.id,
        number: row.number,
        file: files.get(row.file_id) ?? null,
        approvedOn: row.approved_on,
        expiresOn: row.expires_on,
        note: row.note,
        addedBy: members.get(row.created_by) ?? null,
        addedAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
      })),
      sharedWith: shared.map((row) => ({
        shareId: row.id,
        funder: row.funder_name,
        number: row.number,
        at: iso(row.decided_at ?? row.opened_at),
      })),
    };
  }

  /** Adds the next version, working its last day out from its kind where nobody gave one. */
  async function insertVersion(
    tx: Tx,
    documentId: string,
    number: number,
    kind: KindRow,
    body: DocumentVersionInput,
    membershipId: string,
  ): Promise<string | null> {
    if (!(await fileReady(tx, body.fileId, membershipId))) {
      throw deps.refuse(409, passportRefusals.fileNotReady, [
        { field: 'body.fileId', message: passportRefusals.fileNotReady },
      ]);
    }
    const expiresOn = body.neverExpires
      ? null
      : (body.expiresOn ??
        (kind.lasts_months === null || body.approvedOn === null
          ? null
          : addMonths(body.approvedOn, kind.lasts_months)));
    await passportDb(tx)
      .insertInto('passport.document_version')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        document_id: documentId,
        number,
        file_id: body.fileId,
        approved_on: body.approvedOn,
        expires_on: expiresOn,
        note: blank(body.note),
        created_by: membershipId,
        updated_by: membershipId,
      }))
      .execute();
    return expiresOn;
  }

  const getDocument = ({ tx, input }: Args<DocumentParams>): Promise<ProfileDocument> =>
    readDocument(tx, input.params.documentId);

  async function addDocument({
    tx,
    context,
    input,
  }: Args<{ body: DocumentInput }>): Promise<ProfileDocument> {
    const by = context.membership.id;
    const db = passportDb(tx);
    const kind = await openKind(tx, input.body.kindId);
    const { count } = await db
      .selectFrom('passport.document')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_DOCUMENTS) throw deps.refuse(409, passportRefusals.tooMany);
    const { id } = await db
      .insertInto('passport.document')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind_id: kind.id,
        title: input.body.title,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const expiresOn = await insertVersion(tx, id, 1, kind, input.body, by);
    await context.audit.record({
      action: 'passport.document.added',
      entityId: id,
      changes: {
        'passport.document.kind_id': { after: kind.id },
        'passport.document.title': { after: input.body.title },
        'passport.document_version.expires_on': { after: expiresOn },
      },
    });
    return readDocument(tx, id);
  }

  async function updateDocument({
    tx,
    context,
    input,
  }: Args<DocumentParams & { body: DocumentUpdate }>): Promise<ProfileDocument> {
    const { documentId } = input.params;
    const { kindId, title, archived } = input.body;
    const db = passportDb(tx);
    const found = await db
      .selectFrom('passport.document')
      .select(['kind_id', 'title', 'archived_at'])
      .where('id', '=', documentId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.kind_id !== kindId) await openKind(tx, kindId);
    const changes = changesBetween(
      'passport.document',
      { ...found, archived_at: found.archived_at !== null },
      { kind_id: kindId, title, archived_at: archived },
      ['kind_id', 'title'],
    );
    if (Object.keys(changes).length > 0) {
      await db
        .updateTable('passport.document')
        .set((eb) => ({
          kind_id: kindId,
          title,
          archived_at: archived ? (found.archived_at ?? eb.fn<Date>('now', [])) : null,
          updated_by: context.membership.id,
        }))
        .where('id', '=', documentId)
        .execute();
      await context.audit.record({
        action: 'passport.document.changed',
        entityId: documentId,
        changes,
      });
    }
    return readDocument(tx, documentId);
  }

  async function addDocumentVersion({
    tx,
    context,
    input,
  }: Args<DocumentParams & { body: DocumentVersionInput }>): Promise<ProfileDocument> {
    const { documentId } = input.params;
    const db = passportDb(tx);
    // Locked, so two versions added at once take two numbers.
    const found = await db
      .selectFrom('passport.document')
      .select(['kind_id', 'archived_at'])
      .where('id', '=', documentId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.archived_at !== null) throw deps.refuse(409, passportRefusals.documentArchived);
    const kind = await db
      .selectFrom('passport.document_kind')
      .select(kindColumns)
      .where('id', '=', found.kind_id)
      .executeTakeFirstOrThrow();
    const { last } = await db
      .selectFrom('passport.document_version')
      .select((eb) => eb.fn.max('number').as('last'))
      .where('document_id', '=', documentId)
      .executeTakeFirstOrThrow();
    const number = last + 1;
    if (number > MAX_VERSIONS) throw deps.refuse(409, passportRefusals.tooMany);
    const by = context.membership.id;
    const expiresOn = await insertVersion(tx, documentId, number, kind, input.body, by);
    await context.audit.record({
      action: 'passport.document.version_added',
      entityId: documentId,
      changes: {
        'passport.document_version.number': { after: number },
        'passport.document_version.expires_on': { after: expiresOn },
      },
    });
    return readDocument(tx, documentId);
  }

  async function setVersionExpiry({
    tx,
    context,
    input,
  }: Args<{
    params: { documentId: string; versionId: string };
    body: { expiresOn: string | null };
  }>): Promise<ProfileDocument> {
    const { documentId, versionId } = input.params;
    const { expiresOn } = input.body;
    const db = passportDb(tx);
    const found = await db
      .selectFrom('passport.document_version')
      .select((eb) => [
        eb.cast<string | null>('approved_on', 'text').as('approved_on'),
        eb.cast<string | null>('expires_on', 'text').as('expires_on'),
      ])
      .where('id', '=', versionId)
      .where('document_id', '=', documentId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (expiresOn !== null && found.approved_on !== null && expiresOn < found.approved_on) {
      throw field('expiresOn', passportMessages.dates);
    }
    if (found.expires_on !== expiresOn) {
      await db
        .updateTable('passport.document_version')
        .set({ expires_on: expiresOn, updated_by: context.membership.id })
        .where('id', '=', versionId)
        .execute();
      await context.audit.record({
        action: 'passport.document.expiry_changed',
        entityId: documentId,
        changes: {
          'passport.document_version.expires_on': { before: found.expires_on, after: expiresOn },
        },
      });
    }
    return readDocument(tx, documentId);
  }

  const listDocumentKinds = async ({ tx }: { tx: Tx }) => ({ kinds: await readKinds(tx) });

  async function readKind(tx: Tx, kindId: string): Promise<DocumentKind> {
    const row = await passportDb(tx)
      .selectFrom('passport.document_kind')
      .select(kindColumns)
      .where('id', '=', kindId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toKind(row);
  }

  const kindValues = (body: DocumentKindInput) => ({
    name: body.name,
    guidance: blank(body.guidance),
    needed: body.needed,
    lasts_months: body.lastsMonths,
    remind_days: body.remindDays,
  });

  /** Whether another kind already has this name, whatever its case. */
  async function nameTaken(tx: Tx, name: string, except?: string): Promise<boolean> {
    let query = passportDb(tx)
      .selectFrom('passport.document_kind')
      .select('id')
      .where((eb) =>
        eb(eb.fn<string>('lower', ['name']), '=', eb.fn<string>('lower', [eb.val(name)])),
      );
    if (except !== undefined) query = query.where('id', '<>', except);
    return (await query.executeTakeFirst()) !== undefined;
  }

  async function addDocumentKind({
    tx,
    context,
    input,
  }: Args<{ body: DocumentKindInput }>): Promise<DocumentKind> {
    const db = passportDb(tx);
    if (await nameTaken(tx, input.body.name)) throw deps.refuse(409, passportRefusals.kindTaken);
    const { count, last } = await db
      .selectFrom('passport.document_kind')
      .select((eb) => [
        eb.fn.countAll<string>().as('count'),
        eb.fn.coalesce(eb.fn.max('position'), eb.val(0)).as('last'),
      ])
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_KINDS) throw deps.refuse(409, passportRefusals.tooMany);
    const values = kindValues(input.body);
    const { id } = await db
      .insertInto('passport.document_kind')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values,
        position: Math.min(last + 1, 999),
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'passport.document_kind.added',
      entityId: id,
      changes: changesBetween('passport.document_kind', {}, values, Object.keys(values)),
    });
    return readKind(tx, id);
  }

  async function updateDocumentKind({
    tx,
    context,
    input,
  }: Args<{ params: { kindId: string }; body: DocumentKindUpdate }>): Promise<DocumentKind> {
    const { kindId } = input.params;
    const db = passportDb(tx);
    const found = await db
      .selectFrom('passport.document_kind')
      .select(kindColumns)
      .where('id', '=', kindId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (await nameTaken(tx, input.body.name, kindId)) {
      throw deps.refuse(409, passportRefusals.kindTaken);
    }
    const values = kindValues(input.body);
    const changes = changesBetween(
      'passport.document_kind',
      { ...found, archived_at: found.archived_at !== null },
      { ...values, archived_at: input.body.archived },
      Object.keys(values),
    );
    if (Object.keys(changes).length > 0) {
      await db
        .updateTable('passport.document_kind')
        .set((eb) => ({
          ...values,
          archived_at: input.body.archived ? (found.archived_at ?? eb.fn<Date>('now', [])) : null,
          updated_by: context.membership.id,
        }))
        .where('id', '=', kindId)
        .execute();
      await context.audit.record({
        action: 'passport.document_kind.changed',
        entityId: kindId,
        changes,
      });
    }
    return readKind(tx, kindId);
  }

  return {
    getDocument,
    addDocument,
    updateDocument,
    addDocumentVersion,
    setVersionExpiry,
    listDocumentKinds,
    addDocumentKind,
    updateDocumentKind,
    readKind,
    readDocument,
  };
}

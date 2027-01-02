// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's side of sharing (ADR 0084). A member opens a funder's
// request with its code and chooses what goes; a member who may approve
// sees exactly that, and sends it or refuses. Until then the page is built
// from the profile as it stands. The answer fixes it: the words, the
// people and the versions are copied to the share's own rows, and
// passport.deliver_share() gives the funder its own copy in the same
// transaction. The files follow, copied by a job.

import {
  passportMessages,
  passportRefusals,
  shareStatuses,
  type ApproveShare,
  type FunderConnection,
  type Share,
  type ShareChoices,
  type ShareDocument,
  type ShareList,
  type ShareQuery,
  type ShareStatus,
  type ShareSummary,
} from '../contracts/index.ts';
import { hashCode } from './codes.ts';
import {
  askedDocuments,
  currentContent,
  currentPeople,
  knownSections,
  storedContent,
  suggestion,
} from './content.ts';
import {
  blank,
  fieldProblem,
  iso,
  isoOrNull,
  passportDb,
  type Args,
  type PassportContext,
  type PassportDependencies,
  type Tx,
} from './context.ts';
import { readDocuments, readKinds } from './documents.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import type { WaitingShare } from './todo.ts';

const selectShares = (tx: Tx) =>
  passportDb(tx)
    .selectFrom('passport.share as s')
    .innerJoin('passport.funder_connection as c', 'c.id', 's.connection_id')
    .select((eb) => [
      's.id',
      's.connection_id',
      'c.funder_name',
      'c.stopped_at',
      's.purpose',
      's.status',
      eb.cast<string>('s.closes_on', 'text').as('closes_on'),
      's.opened_at',
      's.decided_at',
    ]);

type SummaryRow = Awaited<ReturnType<ReturnType<typeof selectShares>['executeTakeFirstOrThrow']>>;

/** A share nobody answered by its last day is closed, which is worked out and never stored. */
const statusOn = (row: { status: string; closes_on: string }, today: string): ShareStatus =>
  row.status === 'waiting' && row.closes_on < today
    ? 'closed'
    : (shareStatuses.find((status) => status === row.status) ?? 'closed');

/** Stands for what a page says would go, down to the version of each document. */
async function readingOf(
  shown: Pick<Share, 'sections' | 'documents' | 'content' | 'people'>,
): Promise<string> {
  const parts = [shown.sections, shown.documents, shown.content, shown.people];
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('base64url');
}

const toSummary = (row: SummaryRow, today: string): ShareSummary => ({
  id: row.id,
  connectionId: row.connection_id,
  funder: row.funder_name,
  purpose: row.purpose,
  status: statusOn(row, today),
  closesOn: row.closes_on,
  openedAt: iso(row.opened_at),
  decidedAt: isoOrNull(row.decided_at),
});

/** The shares that wait for an answer, soonest to close first, for the to-do list. */
export async function waitingShares(tx: Tx, today: string): Promise<WaitingShare[]> {
  const rows = await selectShares(tx)
    .where('s.status', '=', 'waiting')
    .where((eb) => eb(eb.cast<string>('s.closes_on', 'text'), '>=', today))
    .orderBy('s.closes_on')
    .limit(PAGE_SIZE)
    .execute();
  return rows.map(({ id, funder_name, closes_on }) => ({
    id,
    funder: funder_name,
    closesOn: closes_on,
  }));
}

export interface ShareParams {
  readonly params: { readonly shareId: string };
}

export interface ConnectionParams {
  readonly params: { readonly connectionId: string };
}

interface OpenedRequest {
  request_id: string;
  funder_tenant_id: string;
  funder_name: string;
  purpose: string;
  sections: string[];
  documents: unknown;
  closes_on: string;
}

/** Which document answers each one asked for, as the audit log says it. */
const inWords = (answers: readonly ShareDocument[]): string =>
  answers
    .map(
      ({ asked, title, notHeld }) =>
        `${asked.name}: ${title ?? (notHeld ? 'We do not have this' : 'No answer')}`,
    )
    .join('; ');

export function shareHandlers(deps: PassportDependencies) {
  const field = fieldProblem(deps);

  /** Whether the funder's request took the answer: false when it is no longer open. */
  async function deliver(tx: Tx, shareId: string): Promise<boolean> {
    const { delivered } = await tx
      .selectNoFrom((eb) =>
        eb
          .fn<boolean>('passport.deliver_share', [eb.cast<string>(eb.val(shareId), 'uuid')])
          .as('delivered'),
      )
      .executeTakeFirstOrThrow();
    return delivered;
  }

  /** What answers each asked document today: what a member chose, or the likeliest of the organisation's own. */
  async function currentAnswers(tx: Tx, shareId: string, asked: unknown): Promise<ShareDocument[]> {
    const documents = await readDocuments(tx, await deps.today(tx));
    const byId = new Map(documents.map((document) => [document.id, document]));
    const codeOf = new Map((await readKinds(tx)).map(({ id, code }) => [id, code]));
    const chosen = new Map(
      (
        await passportDb(tx)
          .selectFrom('passport.share_document')
          .select(['position', 'document_id', 'not_held'])
          .where('share_id', '=', shareId)
          .execute()
      ).map((row) => [row.position, row]),
    );
    return askedDocuments(asked).map((wanted, position) => {
      const choice = chosen.get(position);
      const document =
        choice === undefined
          ? suggestion(wanted, documents, codeOf)
          : (byId.get(choice.document_id ?? '') ?? null);
      return {
        position,
        asked: wanted,
        documentId: document?.id ?? null,
        versionId: document?.versionId ?? null,
        title: document?.title ?? null,
        number: document?.number ?? null,
        approvedOn: document?.approvedOn ?? null,
        expiresOn: document?.expiresOn ?? null,
        notHeld: choice?.not_held ?? false,
        delivered: false,
      };
    });
  }

  /** What went, from the share's own rows. */
  async function fixedAnswers(tx: Tx, shareId: string, asked: unknown): Promise<ShareDocument[]> {
    const rows = await passportDb(tx)
      .selectFrom('passport.share_document as d')
      .leftJoin('passport.document_version as v', 'v.id', 'd.version_id')
      .select((eb) => [
        'd.position',
        'd.document_id',
        'd.version_id',
        'd.title',
        'd.not_held',
        'd.delivered_at',
        'v.number',
        eb.cast<string | null>('v.approved_on', 'text').as('approved_on'),
        eb.cast<string | null>('d.expires_on', 'text').as('expires_on'),
      ])
      .where('d.share_id', '=', shareId)
      .execute();
    const byPosition = new Map(rows.map((row) => [row.position, row]));
    return askedDocuments(asked).map((wanted, position) => {
      const row = byPosition.get(position);
      return {
        position,
        asked: wanted,
        documentId: row?.document_id ?? null,
        versionId: row?.version_id ?? null,
        title: row?.title ?? null,
        number: row?.number ?? null,
        approvedOn: row?.approved_on ?? null,
        expiresOn: row?.expires_on ?? null,
        notHeld: row?.not_held ?? false,
        delivered: (row?.delivered_at ?? null) !== null,
      };
    });
  }

  async function readShare(tx: Tx, shareId: string): Promise<Share> {
    const row = await selectShares(tx)
      .select([
        's.asked_sections',
        's.asked_documents',
        's.sections',
        's.shared_content',
        's.decided_by',
        's.reason',
        's.updated_at',
      ])
      .where('s.id', '=', shareId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const summary = toSummary(row, await deps.today(tx));
    const sections = knownSections(row.sections);
    const open = summary.status === 'waiting';
    const decidedBy =
      row.decided_by === null
        ? null
        : ((await deps.members(tx, [row.decided_by])).get(row.decided_by) ?? null);
    const people = open
      ? sections.includes('people')
        ? (await currentPeople(tx, deps)).map(
            ({ name, role, isTrustee, isMainContact, isSignatory, startedOn }) => ({
              name,
              role,
              isTrustee,
              isMainContact,
              isSignatory,
              startedOn,
            }),
          )
        : []
      : (
          await passportDb(tx)
            .selectFrom('passport.share_person')
            .select((eb) => [
              'name',
              'role',
              'is_trustee',
              'is_main_contact',
              'is_signatory',
              eb.cast<string | null>('started_on', 'text').as('started_on'),
            ])
            .where('share_id', '=', shareId)
            .orderBy('position')
            .execute()
        ).map((person) => ({
          name: person.name,
          role: person.role,
          isTrustee: person.is_trustee,
          isMainContact: person.is_main_contact,
          isSignatory: person.is_signatory,
          startedOn: person.started_on,
        }));
    const documents = open
      ? await currentAnswers(tx, shareId, row.asked_documents)
      : await fixedAnswers(tx, shareId, row.asked_documents);
    const content = open
      ? await currentContent(tx, sections)
      : row.shared_content === null
        ? null
        : storedContent(row.shared_content);
    return {
      ...summary,
      asked: knownSections(row.asked_sections),
      sections,
      documents,
      content,
      people,
      reading: await readingOf({ sections, documents, content, people }),
      decidedBy,
      reason: row.reason,
      updatedAt: iso(row.updated_at),
    };
  }

  /** Locks a share that still waits for an answer, or says why it cannot have one. */
  async function lockWaiting(tx: Tx, shareId: string) {
    const row = await passportDb(tx)
      .selectFrom('passport.share')
      .select((eb) => [
        'connection_id',
        'status',
        'asked_sections',
        'asked_documents',
        'sections',
        eb.cast<string>('closes_on', 'text').as('closes_on'),
      ])
      .where('id', '=', shareId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'waiting') throw deps.refuse(409, passportRefusals.decided);
    if (row.closes_on < (await deps.today(tx))) {
      throw deps.refuse(409, passportRefusals.requestClosed);
    }
    return row;
  }

  async function openShare({
    tx,
    context,
    input,
  }: Args<{ body: { code: string } }>): Promise<Share> {
    const by = context.membership.id;
    await deps.countCode(by);
    const db = passportDb(tx);
    const hash = await hashCode(input.body.code);
    const own = await db
      .selectFrom('passport.profile_request')
      .select('id')
      .where('token_hash', '=', hash)
      .executeTakeFirst();
    if (own !== undefined) throw deps.refuse(409, passportRefusals.codeSelf);
    const profile = await db.selectFrom('passport.profile').select('id').executeTakeFirst();
    if (profile === undefined) throw deps.refuse(409, passportRefusals.notStarted);
    const found = await tx
      .selectFrom((eb) =>
        eb.fn<OpenedRequest>('passport.open_request', [eb.val(hash)]).as('opened'),
      )
      .selectAll()
      .select((eb) => eb.cast<string>('opened.closes_on', 'text').as('closes_on'))
      .executeTakeFirst();
    if (found === undefined) throw deps.refuse(409, passportRefusals.codeWrong);
    const connection = await db
      .insertInto('passport.funder_connection')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        funder_tenant_id: found.funder_tenant_id,
        funder_name: found.funder_name,
        created_by: by,
        updated_by: by,
      }))
      .onConflict((oc) =>
        oc
          .columns(['tenant_id', 'funder_tenant_id'])
          .doUpdateSet({ funder_name: found.funder_name, updated_by: by }),
      )
      .returning(['id', 'stopped_at'])
      .executeTakeFirstOrThrow();
    // Refused here, the whole transaction goes back, so the code still works.
    if (connection.stopped_at !== null) throw deps.refuse(409, passportRefusals.stopped);
    const { id } = await db
      .insertInto('passport.share')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        connection_id: connection.id,
        request_id: found.request_id,
        purpose: found.purpose,
        asked_sections: found.sections,
        asked_documents: JSON.stringify(found.documents),
        closes_on: found.closes_on,
        sections: found.sections,
        opened_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'passport.share.opened', entityId: id });
    return readShare(tx, id);
  }

  async function listShares({ tx, input }: Args<{ query: ShareQuery }>): Promise<ShareList> {
    const { status, connection, cursor } = input.query;
    const offset = decodeCursor(cursor);
    if (offset === null) throw deps.refuse(400, passportRefusals.page);
    const today = await deps.today(tx);
    let query = selectShares(tx);
    if (connection !== undefined) query = query.where('s.connection_id', '=', connection);
    if (status === 'waiting' || status === 'closed') {
      query = query
        .where('s.status', '=', 'waiting')
        .where((eb) =>
          eb(eb.cast<string>('s.closes_on', 'text'), status === 'waiting' ? '>=' : '<', today),
        );
    } else if (status !== undefined) {
      query = query.where('s.status', '=', status);
    }
    const rows = await query
      .orderBy('s.opened_at', 'desc')
      .orderBy('s.id')
      .offset(offset)
      .limit(PAGE_SIZE + 1)
      .execute();
    const { items, nextCursor } = toPage(rows, offset);
    return { shares: items.map((row) => toSummary(row, today)), nextCursor };
  }

  const getShare = ({ tx, input }: Args<ShareParams>): Promise<Share> =>
    readShare(tx, input.params.shareId);

  /** Saves the answer to each asked document, one row for each. */
  async function saveAnswers(
    tx: Tx,
    shareId: string,
    answers: readonly {
      readonly position: number;
      readonly documentId: string | null;
      readonly notHeld: boolean;
      readonly versionId?: string | null;
      readonly title?: string | null;
      readonly expiresOn?: string | null;
    }[],
  ): Promise<void> {
    if (answers.length === 0) return;
    await passportDb(tx)
      .insertInto('passport.share_document')
      .values((eb) =>
        answers.map((answer) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          share_id: shareId,
          position: answer.position,
          document_id: answer.documentId,
          version_id: answer.versionId ?? null,
          title: answer.title ?? null,
          expires_on: answer.expiresOn ?? null,
          not_held: answer.notHeld,
        })),
      )
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'share_id', 'position']).doUpdateSet((eb) => ({
          document_id: eb.ref('excluded.document_id'),
          version_id: eb.ref('excluded.version_id'),
          title: eb.ref('excluded.title'),
          expires_on: eb.ref('excluded.expires_on'),
          not_held: eb.ref('excluded.not_held'),
        })),
      )
      .execute();
  }

  async function chooseShare({
    tx,
    context,
    input,
  }: Args<ShareParams & { body: ShareChoices }>): Promise<Share> {
    const { shareId } = input.params;
    const { sections, documents } = input.body;
    const found = await lockWaiting(tx, shareId);
    const asked = askedDocuments(found.asked_documents);
    const positions = new Set(documents.map(({ position }) => position));
    if (
      positions.size !== documents.length ||
      documents.some(({ position }) => position >= asked.length)
    ) {
      throw field('documents', passportMessages.document);
    }
    if (sections.some((section) => !found.asked_sections.includes(section))) {
      throw field('sections', passportMessages.notAsked);
    }
    const wanted = documents.flatMap(({ documentId }) => (documentId === null ? [] : [documentId]));
    const open = new Set(
      (await readDocuments(tx, await deps.today(tx)))
        .filter(({ archived }) => !archived)
        .map(({ id }) => id),
    );
    if (wanted.some((id) => !open.has(id))) throw field('documents', passportMessages.document);
    const before = await currentAnswers(tx, shareId, found.asked_documents);
    await saveAnswers(
      tx,
      shareId,
      documents.map((answer) => ({
        ...answer,
        notHeld: answer.notHeld && answer.documentId === null,
      })),
    );
    await passportDb(tx)
      .updateTable('passport.share')
      .set({ sections: knownSections(sections), updated_by: context.membership.id })
      .where('id', '=', shareId)
      .execute();
    const now = await currentAnswers(tx, shareId, found.asked_documents);
    const moved = before.filter(
      ({ position, documentId, notHeld }) =>
        documentId !== now[position]?.documentId || notHeld !== now[position].notHeld,
    );
    const moves = new Set(moved.map(({ position }) => position));
    await context.audit.record({
      action: 'passport.share.changed',
      entityId: shareId,
      changes: {
        'passport.share.sections': { before: found.sections, after: sections },
        ...(moved.length === 0
          ? {}
          : {
              'passport.share_document.title': {
                before: inWords(moved),
                after: inWords(now.filter(({ position }) => moves.has(position))),
              },
            }),
      },
    });
    return readShare(tx, shareId);
  }

  /** Whether each version's file can still be copied: clean, and not erased. */
  async function filesReady(tx: Tx, versionIds: readonly string[]): Promise<boolean> {
    if (versionIds.length === 0) return true;
    const rows = await passportDb(tx)
      .selectFrom('passport.document_version as v')
      .innerJoin('app.file as f', 'f.id', 'v.file_id')
      .select('v.id')
      .where('v.id', 'in', [...versionIds])
      .where('f.scan_state', '=', 'clean')
      .where('f.erased_at', 'is', null)
      .execute();
    return new Set(rows.map(({ id }) => id)).size === new Set(versionIds).size;
  }

  async function approveShare({
    tx,
    context,
    input,
  }: Args<ShareParams & { body: ApproveShare }>): Promise<Share> {
    const { shareId } = input.params;
    const by = context.membership.id;
    const db = passportDb(tx);
    const found = await lockWaiting(tx, shareId);
    // It cannot be taken back, so nothing goes that was not on the page they approved.
    if ((await readShare(tx, shareId)).reading !== input.body.reading) {
      throw deps.refuse(409, passportRefusals.shareMoved);
    }
    const { stopped_at } = await db
      .selectFrom('passport.funder_connection')
      .select('stopped_at')
      .where('id', '=', found.connection_id)
      .executeTakeFirstOrThrow();
    if (stopped_at !== null) throw deps.refuse(409, passportRefusals.stopped);
    const sections = knownSections(found.sections);
    const answers = await currentAnswers(tx, shareId, found.asked_documents);
    const versions = answers.flatMap(({ versionId }) => (versionId === null ? [] : [versionId]));
    if (sections.length + versions.length === 0) {
      throw deps.refuse(409, passportRefusals.nothingChosen);
    }
    if (answers.some(({ asked, documentId, notHeld }) => asked.needed && !documentId && !notHeld)) {
      throw deps.refuse(409, passportRefusals.neededMissing);
    }
    if (!(await filesReady(tx, versions))) throw deps.refuse(409, passportRefusals.filesNotReady);
    const content = await currentContent(tx, sections);
    if (content === null) throw deps.refuse(409, passportRefusals.notStarted);

    await saveAnswers(tx, shareId, answers);
    const people = sections.includes('people') ? await currentPeople(tx, deps) : [];
    if (people.length > 0) {
      await db
        .insertInto('passport.share_person')
        .values((eb) =>
          people.map((person, position) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            share_id: shareId,
            position,
            person_id: person.personId,
            name: person.name,
            role: person.role,
            is_trustee: person.isTrustee,
            is_main_contact: person.isMainContact,
            is_signatory: person.isSignatory,
            started_on: person.startedOn,
          })),
        )
        .execute();
    }
    await db
      .updateTable('passport.share')
      .set((eb) => ({
        status: 'approved',
        shared_content: JSON.stringify(content),
        decided_at: eb.fn<Date>('now', []),
        decided_by: by,
        updated_by: by,
      }))
      .where('id', '=', shareId)
      .execute();
    if (!(await deliver(tx, shareId))) throw deps.refuse(409, passportRefusals.requestClosed);
    const files = await db
      .selectFrom('passport.share_document')
      .select('id')
      .where('share_id', '=', shareId)
      .where('version_id', 'is not', null)
      .execute();
    for (const { id } of files) {
      await deps.queueCopy(tx, id, { membershipId: by, requestId: context.requestId });
    }
    await context.audit.record({
      action: 'passport.share.approved',
      entityId: shareId,
      changes: { 'passport.share.sections': { after: sections } },
    });
    return readShare(tx, shareId);
  }

  async function refuse(
    tx: Tx,
    context: PassportContext,
    shareId: string,
    reason: string | null,
  ): Promise<void> {
    await passportDb(tx)
      .updateTable('passport.share')
      .set((eb) => ({
        status: 'refused',
        reason,
        decided_at: eb.fn<Date>('now', []),
        decided_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .where('id', '=', shareId)
      .execute();
    // A request the funder has since closed needs no answer, so false is as good.
    await deliver(tx, shareId);
    await context.audit.record({ action: 'passport.share.refused', entityId: shareId });
  }

  async function refuseShare({
    tx,
    context,
    input,
  }: Args<ShareParams & { body: { reason: string } }>): Promise<Share> {
    const { shareId } = input.params;
    await lockWaiting(tx, shareId);
    await refuse(tx, context, shareId, blank(input.body.reason));
    return readShare(tx, shareId);
  }

  async function readConnections(tx: Tx, connectionId?: string): Promise<FunderConnection[]> {
    let query = passportDb(tx)
      .selectFrom('passport.funder_connection as c')
      .select((eb) => [
        'c.id',
        'c.funder_name',
        'c.stopped_at',
        'c.created_at',
        eb
          .selectFrom('passport.share as s')
          .select((inner) => inner.fn.countAll<string>().as('count'))
          .whereRef('s.connection_id', '=', 'c.id')
          .where('s.status', '=', 'approved')
          .as('shares'),
        eb
          .selectFrom('passport.share as s')
          .select((inner) => inner.fn.max('s.decided_at').as('last'))
          .whereRef('s.connection_id', '=', 'c.id')
          .where('s.status', '=', 'approved')
          .as('last_shared_at'),
      ])
      .orderBy('c.funder_name')
      .orderBy('c.id');
    if (connectionId !== undefined) query = query.where('c.id', '=', connectionId);
    return (await query.execute()).map((row) => ({
      id: row.id,
      funder: row.funder_name,
      allowed: row.stopped_at === null,
      firstOpenedAt: iso(row.created_at),
      shares: Number(row.shares ?? 0),
      lastSharedAt: isoOrNull(row.last_shared_at),
    }));
  }

  const listConnections = async ({ tx }: { tx: Tx }) => ({
    connections: await readConnections(tx),
  });

  async function readConnection(tx: Tx, connectionId: string): Promise<FunderConnection> {
    const [connection] = await readConnections(tx, connectionId);
    if (connection === undefined) throw deps.notFound();
    return connection;
  }

  async function lockConnection(tx: Tx, connectionId: string): Promise<{ stopped: boolean }> {
    const row = await passportDb(tx)
      .selectFrom('passport.funder_connection')
      .select('stopped_at')
      .where('id', '=', connectionId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return { stopped: row.stopped_at !== null };
  }

  /** Stopping twice, or allowing twice, answers the same and records nothing. */
  async function stopConnection({
    tx,
    context,
    input,
  }: Args<ConnectionParams>): Promise<FunderConnection> {
    const { connectionId } = input.params;
    const db = passportDb(tx);
    if (!(await lockConnection(tx, connectionId)).stopped) {
      const waiting = await db
        .selectFrom('passport.share')
        .select('id')
        .where('connection_id', '=', connectionId)
        .where('status', '=', 'waiting')
        .forUpdate()
        .execute();
      for (const { id } of waiting) await refuse(tx, context, id, null);
      await db
        .updateTable('passport.funder_connection')
        .set((eb) => ({
          stopped_at: eb.fn<Date>('now', []),
          stopped_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .where('id', '=', connectionId)
        .execute();
      await context.audit.record({
        action: 'passport.funder_connection.stopped',
        entityId: connectionId,
      });
    }
    return readConnection(tx, connectionId);
  }

  async function allowConnection({
    tx,
    context,
    input,
  }: Args<ConnectionParams>): Promise<FunderConnection> {
    const { connectionId } = input.params;
    if ((await lockConnection(tx, connectionId)).stopped) {
      await passportDb(tx)
        .updateTable('passport.funder_connection')
        .set({ stopped_at: null, stopped_by: null, updated_by: context.membership.id })
        .where('id', '=', connectionId)
        .execute();
      await context.audit.record({
        action: 'passport.funder_connection.allowed',
        entityId: connectionId,
      });
    }
    return readConnection(tx, connectionId);
  }

  return {
    openShare,
    listShares,
    getShare,
    chooseShare,
    approveShare,
    refuseShare,
    listConnections,
    stopConnection,
    allowConnection,
    readShare,
  };
}

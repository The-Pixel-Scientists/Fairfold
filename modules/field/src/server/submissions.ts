// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What comes back from a phone (ADR 0080). Everything runs in the request's
// transaction: the record is read as it is now, compared answer by answer
// (./merge.ts), and saved through the tool's own source. With a clash, the
// changed answers wait here for a person and nothing overwrites a
// colleague's work. Lines to add and photos go on the record either way.
//
// A waiting submission is compared with the record again each time it is
// opened and when it is settled, so a person always decides on what the
// record holds now. Its answers are deleted when it is settled, and any that
// are not used go in the record's own history first.

import {
  fieldRefusals,
  PAGE_SIZE,
  type FieldAnswer,
  type FieldAnswers,
  type FieldDefinition,
  type SendInput,
  type SettleInput,
  type Submission,
  type SubmissionQuery,
  type SubmissionSummary,
} from '../contracts/index.ts';
import {
  fieldDb,
  iso,
  isoOrNull,
  type Args,
  type FieldContext,
  type FieldDependencies,
  type Tx,
} from './context.ts';
import { answers as isAnswer, merge, sameAnswer } from './merge.ts';
import { lockPacket, storedAnswers, type PacketParams } from './packets.ts';
import { reachOf, type Reach } from './reach.ts';
import type { FieldRecord, FieldSource } from './source.ts';

export interface SubmissionParams {
  readonly params: { readonly submissionId: string };
}

const GONE = 'A question that is no longer on this record';

const select = (tx: Tx) =>
  fieldDb(tx)
    .selectFrom('field.submission as s')
    .innerJoin('field.device as d', 'd.id', 's.device_id')
    .selectAll('s')
    .select('d.name as phone');

type Row = Awaited<ReturnType<ReturnType<typeof select>['execute']>>[number];

export const oversees = (context: FieldContext): boolean =>
  context.membership.permissions.has('field.sends.oversee');

export function submissionHandlers<Context extends FieldContext>(deps: FieldDependencies<Context>) {
  async function summaries(
    tx: Tx,
    reach: Reach<Context>,
    rows: readonly Row[],
  ): Promise<SubmissionSummary[]> {
    const names = await deps.memberNames(
      tx,
      rows.map(({ membership_id: id }) => id),
    );
    const titles = new Map<string, string>();
    for (const [kind, source] of reach.sources) {
      const ids = rows.filter((row) => row.record_kind === kind).map((row) => row.record_id);
      if (ids.length === 0) continue;
      for (const [id, title] of await source.titles(tx, [...new Set(ids)])) {
        titles.set(`${kind}:${id}`, title);
      }
    }
    return rows.map((row) => {
      const source = reach.sources.get(row.record_kind);
      const title = titles.get(`${row.record_kind}:${row.record_id}`) ?? null;
      return {
        id: row.id,
        kind: row.record_kind,
        kindLabel: source?.label ?? row.record_kind,
        title,
        path: title === null || source === undefined ? null : source.path(row.record_id),
        status: row.status as SubmissionSummary['status'],
        sentBy: { membershipId: row.membership_id, name: names.get(row.membership_id) ?? null },
        phone: row.phone,
        capturedAt: iso(row.captured_at),
        receivedAt: iso(row.created_at),
        settledAt: isoOrNull(row.settled_at),
        changedCount: row.changed.length,
        clashCount: row.clashed.length,
        photoCount: row.photo_count,
      };
    });
  }

  /** The submission, when it is the member's own or they oversee everyone's, and they may use its kind. */
  async function reachable(tx: Tx, context: Context, id: string, lock = false) {
    let find = select(tx).where('s.id', '=', id);
    if (lock) find = find.forUpdate('s');
    if (!oversees(context)) find = find.where('s.membership_id', '=', context.membership.id);
    const row = await find.executeTakeFirst();
    const reach = await reachOf(deps, tx, context);
    const source = row === undefined ? undefined : reach.sources.get(row.record_kind);
    if (row === undefined || source === undefined) throw deps.notFound();
    return { row, source, reach };
  }

  /** How a waiting submission stands against the record as it is now. */
  async function compare(tx: Tx, row: Row, record: FieldRecord) {
    const { base } = await fieldDb(tx)
      .selectFrom('field.packet')
      .select('base')
      .where('id', '=', row.packet_id)
      .executeTakeFirstOrThrow();
    const sent = storedAnswers(row.answers);
    const known = new Set(record.fields.map(({ id }) => id));
    return merge({
      sha256: deps.sha256,
      packetId: row.packet_id,
      fields: record.fields,
      base: base as Record<string, string>,
      now: record.answers,
      sent: Object.fromEntries(Object.entries(sent).filter(([id]) => known.has(id))),
    });
  }

  async function detail(
    tx: Tx,
    context: Context,
    { row, source, reach }: Awaited<ReturnType<typeof reachable>>,
  ): Promise<Submission> {
    const [summary] = await summaries(tx, reach, [row]);
    if (summary === undefined) throw deps.notFound();
    const record = await source.read(tx, row.record_id);
    const fields = new Map<string, FieldDefinition>(
      (record?.fields ?? []).map((field) => [field.id, field]),
    );
    const waiting = row.status === 'waiting' && record !== null;
    const merged = waiting ? await compare(tx, row, record) : null;
    const sent = storedAnswers(row.answers);
    const pair = (id: string): { field: FieldDefinition; phone: FieldAnswer }[] => {
      const field = fields.get(id);
      const phone = sent[id];
      return field === undefined || phone === undefined ? [] : [{ field, phone }];
    };
    if (waiting) {
      await context.audit.read({
        action: 'field.submission.viewed',
        entityId: row.id,
        ...(row.subject_party_id === null ? {} : { subjectPartyId: row.subject_party_id }),
      });
    }
    const outcome = (id: string): Submission['changed'][number]['outcome'] => {
      const kind = fields.get(id)?.kind;
      if (kind === 'additions') return 'applied';
      if (row.status === 'waiting') return 'waiting';
      if (row.status === 'discarded') return 'kept_record';
      if (row.kept_phone.includes(id)) return 'kept_phone';
      if (row.rewritten.includes(id)) return 'rewritten';
      return row.clashed.includes(id) ? 'kept_record' : 'applied';
    };
    const settler = row.settled_by;
    return {
      ...summary,
      settledBy:
        settler === null
          ? null
          : {
              membershipId: settler,
              name: (await deps.memberNames(tx, [settler])).get(settler) ?? null,
            },
      changed: row.changed.map((id) => ({
        fieldId: id,
        label: fields.get(id)?.label ?? GONE,
        outcome: outcome(id),
      })),
      clashes: (merged?.clashed ?? []).flatMap((id) =>
        pair(id).map(({ field, phone }) => ({
          field,
          phone,
          record: record?.answers[id] ?? '',
        })),
      ),
      waiting: Object.keys(merged?.clean ?? {}).flatMap(pair),
      canSettle: row.status === 'waiting',
    };
  }

  async function sendBack({
    tx,
    context,
    input,
  }: Args<Context, PacketParams & { body: SendInput }>): Promise<Submission> {
    const { packetId } = input.params;
    const { body } = input;
    const packet = await lockPacket(tx, packetId, context.membership.id);
    if (packet === null) throw deps.notFound();
    const db = fieldDb(tx);

    const before = await db
      .selectFrom('field.submission')
      .select(['id', 'send_id'])
      .where('packet_id', '=', packetId)
      .executeTakeFirst();
    if (before !== undefined) {
      if (before.send_id !== body.sendId) throw deps.refuse(409, fieldRefusals.sentBefore);
      return detail(tx, context, await reachable(tx, context, before.id));
    }
    if (packet.stopped) throw deps.refuse(409, fieldRefusals.phoneStopped);
    if (packet.closed_at !== null) throw deps.refuse(409, fieldRefusals.closed);

    const source = (await reachOf(deps, tx, context)).sources.get(packet.record_kind);
    if (source === undefined) throw deps.refuse(409, fieldRefusals.toolOff);
    const record = await source.read(tx, packet.record_id);
    if (record === null) throw deps.refuse(409, fieldRefusals.gone);

    const fields = new Map(record.fields.map((field) => [field.id, field]));
    for (const [id, value] of Object.entries(body.answers)) {
      const field = fields.get(id);
      if (field === undefined || !isAnswer(field, value)) {
        throw deps.refuse(409, fieldRefusals.unknownAnswer);
      }
    }
    if (
      body.photos.some(({ fieldId }) => fieldId !== null && fields.get(fieldId)?.kind !== 'photos')
    ) {
      throw deps.refuse(409, fieldRefusals.unknownAnswer);
    }
    if (body.photos.length > record.photoRoom) throw deps.refuse(409, fieldRefusals.tooManyPhotos);
    const files = body.photos.map(({ fileId }) => fileId);
    if (files.length > 0 && !(await deps.filesReady(tx, files, context.membership.id))) {
      throw deps.refuse(409, fieldRefusals.notReady);
    }
    await source.check(tx, packet.record_id, body.answers);

    const { clean, additions, clashed } = merge({
      sha256: deps.sha256,
      packetId,
      fields: record.fields,
      base: packet.base as Record<string, string>,
      now: record.answers,
      sent: body.answers,
    });
    const waits = clashed.length > 0;
    const now: FieldAnswers = waits ? additions : { ...clean, ...additions };
    if (Object.keys(now).length > 0 || body.photos.length > 0) {
      await source.change(tx, context, packet.record_id, { answers: now, photos: body.photos });
    }
    const held = Object.fromEntries(
      Object.entries(body.answers).filter(([id]) => id in clean || clashed.includes(id)),
    );
    const { id, captured_at: capturedAt } = await db
      .insertInto('field.submission')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        packet_id: packetId,
        device_id: packet.device_id,
        membership_id: context.membership.id,
        send_id: body.sendId,
        record_kind: packet.record_kind,
        record_id: packet.record_id,
        subject_party_id: packet.subject_party_id,
        status: waits ? 'waiting' : 'applied',
        answers: JSON.stringify(waits ? held : {}),
        changed: [...Object.keys(held), ...Object.keys(additions)],
        clashed: [...clashed],
        photo_count: body.photos.length,
        // A phone's clock may be wrong either way (#1128, #1204): the work was finished
        // after it was taken out and before it arrived.
        captured_at: eb.fn<Date>('greatest', [
          eb.cast<Date>(eb.val(packet.created_at), 'timestamptz'),
          eb.fn<Date>('least', [
            eb.cast<Date>(eb.val(body.capturedAt), 'timestamptz'),
            eb.fn<Date>('now', []),
          ]),
        ]),
      }))
      .returning(['id', 'captured_at'])
      .executeTakeFirstOrThrow();
    const captured = iso(capturedAt);
    // The digests stay while a clash waits, to be compared again when it is settled.
    await db
      .updateTable('field.packet')
      .set((eb) => ({
        closed_at: eb.fn<Date>('now', []),
        ...(waits ? {} : { base: '{}' }),
      }))
      .where('id', '=', packetId)
      .execute();
    await context.audit.record({
      action: 'field.submission.received',
      entityId: id,
      ...(packet.subject_party_id === null ? {} : { subjectPartyId: packet.subject_party_id }),
      changes: {
        'field.submission.record_id': { after: packet.record_id },
        'field.submission.status': { after: waits ? 'waiting' : 'applied' },
        'field.submission.photo_count': { after: body.photos.length },
        ...(Date.parse(body.capturedAt) === capturedAt.getTime()
          ? {}
          : { 'field.submission.captured_at': { before: body.capturedAt, after: captured } }),
      },
    });
    return detail(tx, context, await reachable(tx, context, id));
  }

  const replaySubmission = async ({ tx, context, id }: { tx: Tx; context: Context; id: string }) =>
    detail(tx, context, await reachable(tx, context, id));

  /** Ends the wait: the answers go, and so do the packet's digests. */
  async function settle(
    tx: Tx,
    context: Context,
    row: Row,
    values: {
      status: 'applied' | 'discarded';
      clashed: readonly string[];
      keptPhone: readonly string[];
      rewritten: readonly string[];
    },
  ): Promise<void> {
    const db = fieldDb(tx);
    await db
      .updateTable('field.submission')
      .set({
        status: values.status,
        clashed: [...values.clashed],
        kept_phone: [...values.keptPhone],
        rewritten: [...values.rewritten],
        settled_by: context.membership.id,
      })
      .where('id', '=', row.id)
      .execute();
    await db
      .updateTable('field.packet')
      .set({ base: '{}' })
      .where('id', '=', row.packet_id)
      .execute();
  }

  /** Keeps what the phone said and nobody used, in the record's own history. */
  async function keepUnused(
    tx: Tx,
    context: Context,
    source: FieldSource<Tx, Context>,
    record: FieldRecord,
    recordId: string,
    unused: FieldAnswers,
  ): Promise<void> {
    const fields = record.fields.filter(({ id }) => id in unused);
    if (fields.length === 0) return;
    await source.keepUnused(tx, context, recordId, { fields, answers: unused });
  }

  async function settleSubmission({
    tx,
    context,
    input,
  }: Args<Context, SubmissionParams & { body: SettleInput }>): Promise<Submission> {
    const found = await reachable(tx, context, input.params.submissionId, true);
    const { row, source } = found;
    if (row.status !== 'waiting') throw deps.refuse(409, fieldRefusals.settled);
    const record = await source.read(tx, row.record_id);
    if (record === null) throw deps.refuse(409, fieldRefusals.gone);
    const { clean, clashed } = await compare(tx, row, record);
    const { choices } = input.body;
    const sent = storedAnswers(row.answers);
    const fields = new Map(record.fields.map((field) => [field.id, field]));
    if (Object.keys(choices).some((id) => !fields.has(id))) {
      throw deps.refuse(400, fieldRefusals.chooseAll);
    }
    const change: FieldAnswers = { ...clean };
    const keptPhone: string[] = [];
    const rewritten: string[] = [];
    const unused: FieldAnswers = {};
    for (const id of clashed) {
      const choice = choices[id];
      const field = fields.get(id);
      const now = record.answers[id] ?? '';
      // A clash the member has not seen came up while they were choosing.
      if (choice === undefined || !sameAnswer(choice.seen, now)) {
        throw deps.refuse(409, fieldRefusals.movedOn);
      }
      if (field === undefined || !isAnswer(field, choice.keep)) {
        throw deps.refuse(400, fieldRefusals.chooseAll);
      }
      if (!sameAnswer(choice.keep, sent[id])) unused[id] = sent[id] ?? '';
      if (sameAnswer(choice.keep, now)) continue;
      change[id] = choice.keep;
      (sameAnswer(choice.keep, sent[id]) ? keptPhone : rewritten).push(id);
    }
    if (Object.keys(change).length > 0) {
      await source.change(tx, context, row.record_id, { answers: change, photos: [] });
    }
    await keepUnused(tx, context, source, record, row.record_id, unused);
    await settle(tx, context, row, { status: 'applied', clashed, keptPhone, rewritten });
    await context.audit.record({
      action: 'field.submission.settled',
      entityId: row.id,
      ...(row.subject_party_id === null ? {} : { subjectPartyId: row.subject_party_id }),
      changes: {
        'field.submission.status': { before: 'waiting', after: 'applied' },
        'field.submission.clashed': { after: clashed.length },
        'field.submission.kept_phone': { after: keptPhone.length },
        'field.submission.rewritten': { after: rewritten.length },
      },
    });
    return detail(tx, context, await reachable(tx, context, row.id));
  }

  async function discardSubmission({ tx, context, input }: Args<Context, SubmissionParams>) {
    const { row, source } = await reachable(tx, context, input.params.submissionId, true);
    if (row.status !== 'waiting') throw deps.refuse(409, fieldRefusals.settled);
    const record = await source.read(tx, row.record_id);
    if (record !== null) {
      const sent = storedAnswers(row.answers);
      const { clean, clashed } = await compare(tx, row, record);
      const unused = Object.fromEntries(
        Object.entries(sent).filter(([id]) => id in clean || clashed.includes(id)),
      );
      await keepUnused(tx, context, source, record, row.record_id, unused);
    }
    await settle(tx, context, row, {
      status: 'discarded',
      clashed: row.clashed,
      keptPhone: [],
      rewritten: [],
    });
    await context.audit.record({
      action: 'field.submission.discarded',
      entityId: row.id,
      ...(row.subject_party_id === null ? {} : { subjectPartyId: row.subject_party_id }),
      changes: { 'field.submission.status': { before: 'waiting', after: 'discarded' } },
    });
    return detail(tx, context, await reachable(tx, context, row.id));
  }

  async function getSubmission({ tx, context, input }: Args<Context, SubmissionParams>) {
    return detail(tx, context, await reachable(tx, context, input.params.submissionId));
  }

  async function listSubmissions({
    tx,
    context,
    input,
  }: Args<Context, { query: SubmissionQuery }>) {
    const { status, kind, whose, from, to, cursor } = input.query;
    const reach = await reachOf(deps, tx, context);
    const kinds = [...reach.sources.keys()].filter((one) => kind === undefined || one === kind);
    const known = [...reach.sources].map(([of, { label }]) => ({ kind: of, label }));
    if (kinds.length === 0) return { submissions: [], kinds: known, nextCursor: null };
    const zone = await deps.timeZone(tx);
    let rows = select(tx)
      .where('s.record_kind', 'in', kinds)
      .orderBy('s.created_at', 'desc')
      .orderBy('s.id', 'desc')
      .limit(PAGE_SIZE + 1);
    if (!oversees(context) || whose !== 'everyone') {
      rows = rows.where('s.membership_id', '=', context.membership.id);
    }
    if (status !== undefined) rows = rows.where('s.status', '=', status);
    // Days are the tenant's own, whole.
    for (const [day, operator] of [
      [from, '>='],
      [to, '<='],
    ] as const) {
      if (day === undefined) continue;
      rows = rows.where((eb) =>
        eb(
          eb.cast<string>(eb.fn('timezone', [eb.val(zone), 's.created_at']), 'date'),
          operator,
          eb.cast<string>(eb.val(day), 'date'),
        ),
      );
    }
    if (cursor !== undefined) {
      const after = await fieldDb(tx)
        .selectFrom('field.submission')
        .select('id')
        .where((eb) => eb(eb.cast<string>('id', 'text'), '=', cursor))
        .executeTakeFirst();
      if (after === undefined) return { submissions: [], kinds: known, nextCursor: null };
      rows = rows.where((eb) =>
        eb(
          eb.refTuple('s.created_at', 's.id'),
          '<',
          eb
            .selectFrom('field.submission as c')
            .select(['c.created_at', 'c.id'])
            .where('c.id', '=', after.id)
            .$asTuple('created_at', 'id'),
        ),
      );
    }
    const found = await rows.execute();
    const page = found.slice(0, PAGE_SIZE);
    return {
      submissions: await summaries(tx, reach, page),
      kinds: known,
      nextCursor: found.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  return {
    sendBack,
    replaySubmission,
    settleSubmission,
    discardSubmission,
    getSubmission,
    listSubmissions,
  };
}

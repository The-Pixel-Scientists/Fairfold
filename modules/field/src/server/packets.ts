// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records taken out on a phone (ADR 0080). Taking one out reads it through
// the tool's own source, which audits the read, and keeps a digest of each
// answer so a change made meanwhile can be told when it comes back. Only a
// record the tool offers this member can go, one at a time.

import {
  fieldRefusals,
  MAX_PHOTOS,
  type FieldAnswers,
  type Packet,
  type TakeOutInput,
  type WorkItem,
} from '../contracts/index.ts';
import {
  fieldDb,
  iso,
  type Args,
  type FieldContext,
  type FieldDependencies,
  type Tx,
} from './context.ts';
import { digests } from './merge.ts';
import { reachOf } from './reach.ts';
import { readSettings } from './settings.ts';
import type { FieldRecord, FieldSource } from './source.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PacketParams {
  readonly params: { readonly packetId: string };
}

/** The member's own packet, locked for a change, with whether its phone was stopped. */
export async function lockPacket(tx: Tx, packetId: string, membershipId: string) {
  const db = fieldDb(tx);
  const packet = await db
    .selectFrom('field.packet')
    .selectAll()
    .where('id', '=', packetId)
    .where('membership_id', '=', membershipId)
    .forUpdate()
    .executeTakeFirst();
  if (packet === undefined) return null;
  const { stopped_at: stoppedAt } = await db
    .selectFrom('field.device')
    .select('stopped_at')
    .where('id', '=', packet.device_id)
    .executeTakeFirstOrThrow();
  return { ...packet, stopped: stoppedAt !== null };
}

/** The records a member may take out now, soonest first, with those of their phones that hold each. */
export async function workFor<Context extends FieldContext>(
  deps: FieldDependencies<Context>,
  tx: Tx,
  context: Context,
): Promise<WorkItem[]> {
  const { offered } = await reachOf(deps, tx, context);
  const out = await fieldDb(tx)
    .selectFrom('field.packet as p')
    .innerJoin('field.device as d', 'd.id', 'p.device_id')
    .select(['p.record_kind', 'p.record_id', 'd.name'])
    .distinct()
    .where('p.membership_id', '=', context.membership.id)
    .where('p.closed_at', 'is', null)
    .where('d.stopped_at', 'is', null)
    .where((eb) => eb('p.expires_at', '>', eb.fn<Date>('now', [])))
    .orderBy('d.name')
    .execute();
  const items: WorkItem[] = [];
  for (const source of offered) {
    for (const record of await source.offered(tx, context.membership.id)) {
      items.push({
        kind: source.kind,
        kindLabel: source.label,
        ...record,
        phones: out
          .filter((row) => row.record_kind === source.kind && row.record_id === record.recordId)
          .map(({ name }) => name),
      });
    }
  }
  // A record with no day goes last.
  return items.sort((a, b) => (a.on ?? '9999').localeCompare(b.on ?? '9999'));
}

export function packetHandlers<Context extends FieldContext>(deps: FieldDependencies<Context>) {
  const toPacket = (
    source: FieldSource<Tx, Context>,
    row: { id: string; record_id: string; created_at: Date; expires_at: Date },
    record: FieldRecord,
    photos: boolean,
  ): Packet => ({
    id: row.id,
    kind: source.kind,
    kindLabel: source.label,
    recordId: row.record_id,
    title: record.title,
    detail: record.detail,
    on: record.on,
    about: [...record.about],
    fields: record.fields.filter(({ kind }) => photos || kind !== 'photos'),
    answers: { ...record.answers },
    photoRoom: photos ? Math.min(record.photoRoom, MAX_PHOTOS) : 0,
    takenOutAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
  });

  async function listWork({ tx, context }: Args<Context, unknown>) {
    return { items: await workFor(deps, tx, context) };
  }

  async function takeOut({ tx, context, input }: Args<Context, { body: TakeOutInput }>) {
    const { deviceId, kind, recordId } = input.body;
    const db = fieldDb(tx);
    const device = await db
      .selectFrom('field.device')
      .select('stopped_at')
      .where('id', '=', deviceId)
      .where('membership_id', '=', context.membership.id)
      .executeTakeFirst();
    if (device === undefined) throw deps.notFound();
    if (device.stopped_at !== null) throw deps.refuse(409, fieldRefusals.phoneStopped);
    const { sources, offered } = await reachOf(deps, tx, context);
    const source = sources.get(kind);
    if (source === undefined) throw deps.notFound();
    if (!offered.includes(source)) throw deps.refuse(409, fieldRefusals.kindOff);
    const mine = await source.offered(tx, context.membership.id);
    const record = await source.read(tx, recordId);
    if (record === null) throw deps.notFound();
    if (!mine.some((item) => item.recordId === recordId)) {
      throw deps.refuse(409, fieldRefusals.cannotGo);
    }

    // An earlier copy on the same phone is replaced, so one record is never there twice.
    await db
      .updateTable('field.packet')
      .set((eb) => ({ closed_at: eb.fn<Date>('now', []) }))
      .where('device_id', '=', deviceId)
      .where('record_id', '=', recordId)
      .where('record_kind', '=', kind)
      .where('closed_at', 'is', null)
      .execute();
    const { rules } = await readSettings(tx);
    const id = globalThis.crypto.randomUUID();
    const row = await db
      .insertInto('field.packet')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        id,
        device_id: deviceId,
        membership_id: context.membership.id,
        record_kind: kind,
        record_id: recordId,
        subject_party_id: record.subjectPartyId,
        base: JSON.stringify(digests(deps.sha256, id, record.answers)),
        expires_at: new Date(Date.now() + rules.holdDays * DAY_MS),
      }))
      .returning(['id', 'record_id', 'created_at', 'expires_at'])
      .executeTakeFirstOrThrow();
    await source.recordRead(tx, context, recordId, record.subjectPartyId);
    await context.audit.record({
      action: 'field.packet.taken_out',
      entityId: id,
      ...(record.subjectPartyId === null ? {} : { subjectPartyId: record.subjectPartyId }),
      changes: {
        'field.packet.device_id': { after: deviceId },
        'field.packet.record_id': { after: recordId },
        'field.packet.expires_at': { after: iso(row.expires_at) },
      },
    });
    return toPacket(source, row, record, rules.photos);
  }

  /**
   * A repeat of taking out, after a lost reply. The record is read again,
   * so the digests are taken again with it: the phone never holds an answer
   * other than the one it will be compared with.
   */
  async function replayPacket({ tx, context, id }: { tx: Tx; context: Context; id: string }) {
    const packet = await lockPacket(tx, id, context.membership.id);
    if (packet === null || packet.closed_at !== null) throw deps.notFound();
    const source = (await reachOf(deps, tx, context)).sources.get(packet.record_kind);
    const record = (await source?.read(tx, packet.record_id)) ?? null;
    if (source === undefined || record === null) throw deps.notFound();
    await fieldDb(tx)
      .updateTable('field.packet')
      .set({ base: JSON.stringify(digests(deps.sha256, id, record.answers)) })
      .where('id', '=', id)
      .execute();
    await source.recordRead(tx, context, packet.record_id, record.subjectPartyId);
    return toPacket(source, packet, record, (await readSettings(tx)).rules.photos);
  }

  /** The phone deleted its copy with nothing to send. Saying so twice changes nothing. */
  async function removePacket({ tx, context, input }: Args<Context, PacketParams>) {
    const packet = await lockPacket(tx, input.params.packetId, context.membership.id);
    if (packet === null) throw deps.notFound();
    if (packet.closed_at !== null) return undefined;
    await fieldDb(tx)
      .updateTable('field.packet')
      .set((eb) => ({ closed_at: eb.fn<Date>('now', []), base: '{}' }))
      .where('id', '=', packet.id)
      .execute();
    await context.audit.record({
      action: 'field.packet.removed',
      entityId: packet.id,
      ...(packet.subject_party_id === null ? {} : { subjectPartyId: packet.subject_party_id }),
    });
    return undefined;
  }

  /** Whether a photo may be uploaded for a packet: it is the member's own and still to be sent back. */
  async function mayUpload(tx: Tx, context: Context, packetId: string): Promise<void> {
    const packet = await lockPacket(tx, packetId, context.membership.id);
    if (packet === null) throw deps.notFound();
    if (packet.stopped) throw deps.refuse(409, fieldRefusals.phoneStopped);
    if (packet.closed_at !== null) throw deps.refuse(409, fieldRefusals.closed);
  }

  return { listWork, takeOut, replayPacket, removePacket, mayUpload };
}

/** The answers a submission keeps while it waits, as they were stored. */
export const storedAnswers = (value: unknown): FieldAnswers => value as FieldAnswers;

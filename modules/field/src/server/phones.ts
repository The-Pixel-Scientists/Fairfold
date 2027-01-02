// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The phones members use without a signal (ADR 0080). A phone belongs to
// the membership that set it up, and another member's phone reads as
// missing. Stopping one cannot reach it: the phone learns of it when it
// next reaches the server, signed in or not, and wipes itself then.

import {
  fieldRefusals,
  PAGE_SIZE,
  type Device,
  type DeviceInput,
  type DeviceQuery,
  type PhoneState,
  type PhoneStopped,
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
import { readSettings } from './settings.ts';

export interface DeviceParams {
  readonly params: { readonly deviceId: string };
}

const select = (tx: Tx) =>
  fieldDb(tx)
    .selectFrom('field.device as d')
    .select((eb) => [
      'd.id',
      'd.name',
      'd.membership_id',
      'd.created_at',
      'd.last_seen_at',
      'd.stopped_at',
      'd.stopped_by',
      eb
        .selectFrom('field.packet as p')
        .whereRef('p.device_id', '=', 'd.id')
        .where('p.closed_at', 'is', null)
        .where('p.expires_at', '>', eb.fn<Date>('now', []))
        .select((inner) => inner.cast<number>(inner.fn.countAll(), 'integer').as('count'))
        .as('records_out'),
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof select>['execute']>>[number];

export function phoneHandlers<Context extends FieldContext>(deps: FieldDependencies<Context>) {
  async function views(tx: Tx, rows: readonly Row[]): Promise<Device[]> {
    const names = await deps.memberNames(
      tx,
      rows.flatMap((row) => [row.membership_id, ...(row.stopped_by ? [row.stopped_by] : [])]),
    );
    const member = (membershipId: string) => ({
      membershipId,
      name: names.get(membershipId) ?? null,
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      member: member(row.membership_id),
      recordsOut: row.stopped_at === null ? (row.records_out ?? 0) : 0,
      setUpAt: iso(row.created_at),
      lastSeenAt: iso(row.last_seen_at),
      stoppedAt: isoOrNull(row.stopped_at),
      stoppedBy: row.stopped_by === null ? null : member(row.stopped_by),
    }));
  }

  async function phoneState(tx: Tx, deviceId: string, membershipId: string): Promise<PhoneState> {
    const row = await fieldDb(tx)
      .selectFrom('field.device')
      .select(['id', 'name', 'stopped_at'])
      .where('id', '=', deviceId)
      .where('membership_id', '=', membershipId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return {
      deviceId: row.id,
      name: row.name,
      stopped: row.stopped_at !== null,
      rules: (await readSettings(tx)).rules,
    };
  }

  async function setUpPhone({ tx, context, input }: Args<Context, { body: DeviceInput }>) {
    const { id } = await fieldDb(tx)
      .insertInto('field.device')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        membership_id: context.membership.id,
        name: input.body.name,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'field.device.set_up', entityId: id });
    return phoneState(tx, id, context.membership.id);
  }

  const replayPhone = ({ tx, context, id }: { tx: Tx; context: Context; id: string }) =>
    phoneState(tx, id, context.membership.id);

  async function listMyPhones({ tx, context }: Args<Context, unknown>) {
    const rows = await select(tx)
      .where('d.membership_id', '=', context.membership.id)
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id')
      .limit(PAGE_SIZE)
      .execute();
    return { devices: await views(tx, rows) };
  }

  /** A stopped phone still gets an answer, since that is how it learns to wipe itself. */
  async function checkInPhone({ tx, context, input }: Args<Context, DeviceParams>) {
    const { deviceId } = input.params;
    await fieldDb(tx)
      .updateTable('field.device')
      .set((eb) => ({ last_seen_at: eb.fn<Date>('now', []) }))
      .where('id', '=', deviceId)
      .where('membership_id', '=', context.membership.id)
      .where('stopped_at', 'is', null)
      .execute();
    return phoneState(tx, deviceId, context.membership.id);
  }

  /** Asked with no session, so it says nothing else, and leaves when the phone was last seen alone. */
  async function phoneStopped(tx: Tx, deviceId: string): Promise<PhoneStopped> {
    const row = await fieldDb(tx)
      .selectFrom('field.device')
      .select('stopped_at')
      .where('id', '=', deviceId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return { stopped: row.stopped_at !== null };
  }

  async function stop(tx: Tx, context: Context, deviceId: string, owner?: string): Promise<void> {
    const db = fieldDb(tx);
    let find = db
      .selectFrom('field.device')
      .select(['id', 'stopped_at'])
      .where('id', '=', deviceId)
      .forUpdate();
    if (owner !== undefined) find = find.where('membership_id', '=', owner);
    const row = await find.executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.stopped_at !== null) throw deps.refuse(409, fieldRefusals.stoppedAlready);
    await db
      .updateTable('field.device')
      .set({ stopped_by: context.membership.id })
      .where('id', '=', deviceId)
      .execute();
    await context.audit.record({ action: 'field.device.stopped', entityId: deviceId });
  }

  async function stopMyPhone({ tx, context, input }: Args<Context, DeviceParams>) {
    await stop(tx, context, input.params.deviceId, context.membership.id);
    return listMyPhones({ tx, context, input });
  }

  async function stopPhone({ tx, context, input }: Args<Context, DeviceParams>) {
    await stop(tx, context, input.params.deviceId);
    return undefined;
  }

  /** Every phone in the organisation, the most lately seen first. */
  async function listPhones({ tx, input }: Args<Context, { query: DeviceQuery }>) {
    const { state, cursor } = input.query;
    let rows = select(tx)
      .orderBy('d.last_seen_at', 'desc')
      .orderBy('d.id', 'desc')
      .limit(PAGE_SIZE + 1);
    if (state === 'in_use') rows = rows.where('d.stopped_at', 'is', null);
    if (state === 'stopped') rows = rows.where('d.stopped_at', 'is not', null);
    if (cursor !== undefined) {
      const after = await fieldDb(tx)
        .selectFrom('field.device')
        .select(['id'])
        .where((eb) => eb(eb.cast<string>('id', 'text'), '=', cursor))
        .executeTakeFirst();
      if (after === undefined) return { devices: [], nextCursor: null };
      rows = rows.where((eb) =>
        eb(
          eb.refTuple('d.last_seen_at', 'd.id'),
          '<',
          eb
            .selectFrom('field.device as c')
            .select(['c.last_seen_at', 'c.id'])
            .where('c.id', '=', after.id)
            .$asTuple('last_seen_at', 'id'),
        ),
      );
    }
    const found = await rows.execute();
    const page = found.slice(0, PAGE_SIZE);
    return {
      devices: await views(tx, page),
      nextCursor: found.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  return {
    setUpPhone,
    replayPhone,
    listMyPhones,
    checkInPhone,
    phoneStopped,
    stopMyPhone,
    listPhones,
    stopPhone,
  };
}

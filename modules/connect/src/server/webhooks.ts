// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Webhooks and their delivery log (ADR 0034, ADR 0044). Every handler runs
// in the request's transaction, as the session's member. A webhook names
// only events the server defines and its client may read. Its signing
// secret leaves the server once, in the answer that makes it; the API seals
// it and cannot read it back. Audit events hold ids, codes and event names:
// never an address or a secret.

import { idSchema } from '@pixel-scientists/domain';

import {
  MAX_WEBHOOKS_PER_CLIENT,
  connectMessages,
  connectRefusals,
  type Delivery,
  type DeliveryAttempt,
  type DeliveryPage,
  type DeliveryQuery,
  type EventTypeList,
  type Webhook,
  type WebhookInput,
  type WebhookList,
  type WebhookSecret,
  type WebhookStatus,
  type WebhookUpdate,
} from '../contracts/index.ts';
import type { ClientHandlers } from './clients.ts';
import {
  connectDb,
  iso,
  isoOrNull,
  isTaken,
  type Args,
  type ConnectDependencies,
  type ReplayArgs,
  type Tx,
} from './context.ts';

const WEBHOOK = 'connect.webhook';
const DELIVERY = 'connect.webhook_delivery';
const ATTEMPT = 'connect.webhook_attempt';
const PAGE_SIZE = 50;

export interface WebhookParams {
  readonly params: { readonly webhookId: string };
}

// Never the sealed secrets, which app_api has no grant to read.
const webhookColumns = [
  'id',
  'tenant_id',
  'client_id',
  'url',
  'event_types',
  'paused',
  'disabled_at',
  'removed_at',
  'secret_rotated_at',
  'created_at',
  'updated_at',
] as const;

const deliveryColumns = [
  'id',
  'event_id',
  'event_type',
  'sequence',
  'state',
  'code',
  'next_attempt_at',
  'created_at',
] as const;

interface WebhookRow {
  readonly id: string;
  readonly tenant_id: string;
  readonly client_id: string;
  readonly url: string;
  readonly event_types: string[];
  readonly paused: boolean;
  readonly disabled_at: Date | null;
  readonly removed_at: Date | null;
  readonly secret_rotated_at: Date | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

function statusOf(row: WebhookRow): WebhookStatus {
  if (row.disabled_at !== null) return 'disabled';
  if (row.paused) return 'paused';
  return row.secret_rotated_at === null ? 'needs_secret' : 'active';
}

const toWebhook = (row: WebhookRow): Webhook => ({
  id: row.id,
  clientId: row.client_id,
  url: row.url,
  eventTypes: row.event_types,
  status: statusOf(row),
  secretRotatedAt: isoOrNull(row.secret_rotated_at),
  disabledAt: isoOrNull(row.disabled_at),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const sorted = (items: readonly string[]): string[] => [...items].sort();

export function webhookHandlers(deps: ConnectDependencies, clients: ClientHandlers) {
  const selectWebhooks = (tx: Tx) =>
    connectDb(tx).selectFrom(WEBHOOK).select(webhookColumns).where('removed_at', 'is', null);

  /** The webhook's row, locked for a change, or a 404; a removed webhook reads as missing. */
  async function readRow(tx: Tx, webhookId: string, lock = false): Promise<WebhookRow> {
    const query = selectWebhooks(tx).where('id', '=', webhookId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /**
   * Refuses an event the server does not define, with the field at fault,
   * and an event the client may not read.
   */
  function checkEvents(eventTypes: readonly string[], permissions: readonly string[]): void {
    const listed = new Map(deps.events().map((event) => [event.name, event.read]));
    if (eventTypes.some((name) => !listed.has(name))) {
      throw deps.refuse(400, connectMessages.eventType, [
        { field: 'eventTypes', message: connectMessages.eventType },
      ]);
    }
    if (eventTypes.some((name) => !permissions.includes(listed.get(name) as string))) {
      throw deps.refuse(409, connectRefusals.eventNotAllowed);
    }
  }

  /** Refuses, at the field, an address no delivery could reach: better said now than in the log of failed sends. */
  function checkAddress(url: string): void {
    if (!deps.couldDeliverTo(url)) {
      throw deps.refuse(400, connectMessages.urlPublic, [
        { field: 'url', message: connectMessages.urlPublic },
      ]);
    }
  }

  async function unlessUrlTaken<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, connectRefusals.urlTaken) : error;
    }
  }

  function listEventTypes(): Promise<EventTypeList> {
    return Promise.resolve({
      eventTypes: deps.events().map(({ name, read }) => ({ name, read })),
    });
  }

  async function listWebhooks({ tx }: Args<unknown>): Promise<WebhookList> {
    const rows = await selectWebhooks(tx).orderBy('created_at', 'desc').orderBy('id').execute();
    return { webhooks: rows.map(toWebhook) };
  }

  const getWebhook = async ({ tx, input }: Args<WebhookParams>): Promise<Webhook> =>
    toWebhook(await readRow(tx, input.params.webhookId));

  async function createWebhook({
    tx,
    context,
    input,
  }: Args<{ body: WebhookInput }>): Promise<Webhook> {
    const { clientId, url, eventTypes } = input.body;
    // A client the member cannot see is a problem with the form, not a missing page.
    const client = await clients.findRow(tx, clientId);
    if (client === undefined) {
      throw deps.refuse(400, connectMessages.client, [
        { field: 'clientId', message: connectMessages.client },
      ]);
    }
    if (client.revoked_at !== null) throw deps.refuse(409, connectRefusals.revoked);
    checkAddress(url);
    checkEvents(eventTypes, client.permissions);
    const db = connectDb(tx);
    const { count } = await db
      .selectFrom(WEBHOOK)
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('client_id', '=', clientId)
      .where('removed_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_WEBHOOKS_PER_CLIENT) {
      throw deps.refuse(409, connectRefusals.tooManyWebhooks);
    }
    const actor = context.membership.id;
    const { id } = await unlessUrlTaken(() =>
      db
        .insertInto(WEBHOOK)
        .values({
          tenant_id: client.tenant_id,
          client_id: clientId,
          url,
          event_types: [...eventTypes],
          created_by: actor,
          updated_by: actor,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'connect.webhook.created',
      entityId: id,
      changes: {
        [`${WEBHOOK}.client_id`]: { after: clientId },
        [`${WEBHOOK}.event_types`]: { after: sorted(eventTypes) },
      },
    });
    return toWebhook(await readRow(tx, id));
  }

  /**
   * Changes the address, the events and whether the webhook is paused.
   * Unpausing a webhook that was switched off after failing switches it
   * back on and starts its count of failing days again.
   */
  async function updateWebhook({
    tx,
    context,
    input,
  }: Args<WebhookParams & { body: WebhookUpdate }>): Promise<Webhook> {
    const { webhookId } = input.params;
    const row = await readRow(tx, webhookId, true);
    const client = await clients.liveRow(tx, row.client_id);
    const { url, eventTypes, paused } = input.body;
    // Only a new address is checked, so a webhook made before the check can still be paused.
    if (url !== row.url) checkAddress(url);
    checkEvents(eventTypes, client.permissions);
    const switchOn = !paused && row.disabled_at !== null;
    const changes = {
      // An address may hold a path only its owner should know, so the event says only that it changed,
      // and what it was is kept beside it for those who may read the webhook (ADR 0141).
      ...(row.url === url ? {} : { [`${WEBHOOK}.url`]: {} }),
      ...(sorted(row.event_types).join() === sorted(eventTypes).join()
        ? {}
        : {
            [`${WEBHOOK}.event_types`]: {
              before: sorted(row.event_types),
              after: sorted(eventTypes),
            },
          }),
      ...(row.paused === paused
        ? {}
        : { [`${WEBHOOK}.paused`]: { before: row.paused, after: paused } }),
      ...(switchOn ? { [`${WEBHOOK}.disabled_at`]: {} } : {}),
    };
    if (Object.keys(changes).length === 0) return toWebhook(row);
    await unlessUrlTaken(() =>
      connectDb(tx)
        .updateTable(WEBHOOK)
        .set({
          url,
          event_types: [...eventTypes],
          paused,
          ...(switchOn ? { disabled_at: null, failing_since: null } : {}),
          updated_by: context.membership.id,
        })
        .where('id', '=', webhookId)
        .execute(),
    );
    await context.audit.record({
      action: 'connect.webhook.changed',
      entityId: webhookId,
      changes,
      earlier: row.url === url ? {} : { [`${WEBHOOK}.url`]: row.url },
    });
    return toWebhook(await readRow(tx, webhookId));
  }

  /** Removes the webhook: nothing more is sent to it, and its delivery log goes when it ages out. */
  async function removeWebhook({ tx, context, input }: Args<WebhookParams>): Promise<undefined> {
    const { webhookId } = input.params;
    await readRow(tx, webhookId, true);
    await connectDb(tx)
      .updateTable(WEBHOOK)
      .set((eb) => ({ removed_at: eb.fn<Date>('now', []), updated_by: context.membership.id }))
      .where('id', '=', webhookId)
      .execute();
    await context.audit.record({ action: 'connect.webhook.removed', entityId: webhookId });
    return undefined;
  }

  /**
   * Makes a signing secret and shows it this once. The secret before it, if
   * any, still signs for 24 hours, so a receiver can change over without
   * refusing a message.
   */
  async function rotateWebhookSecret({
    tx,
    context,
    input,
  }: Args<WebhookParams>): Promise<WebhookSecret> {
    if (deps.newSigningSecret === undefined) throw deps.refuse(409, connectRefusals.notSetUp);
    const { webhookId } = input.params;
    const row = await readRow(tx, webhookId, true);
    await clients.liveRow(tx, row.client_id);
    const made = deps.newSigningSecret({ tenantId: row.tenant_id, webhookId });
    const { secret_rotated_at: rotatedAt } = await connectDb(tx)
      .updateTable(WEBHOOK)
      .set({
        secret: made.sealed,
        secret_key_version: made.keyVersion,
        updated_by: context.membership.id,
      })
      .where('id', '=', webhookId)
      .returning('secret_rotated_at')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'connect.webhook.secret_rotated',
      entityId: webhookId,
    });
    return { secret: made.value, rotatedAt: iso(rotatedAt as Date) };
  }

  type DeliveryRow = Awaited<ReturnType<typeof readDeliveries>>[number];

  const selectDeliveries = (tx: Tx, webhookId: string) =>
    connectDb(tx).selectFrom(DELIVERY).select(deliveryColumns).where('webhook_id', '=', webhookId);

  const readDeliveries = (query: ReturnType<typeof selectDeliveries>) => query.execute();

  async function withAttempts(tx: Tx, rows: readonly DeliveryRow[]): Promise<Delivery[]> {
    const attempts =
      rows.length === 0
        ? []
        : await connectDb(tx)
            .selectFrom(ATTEMPT)
            .select(['delivery_id', 'number', 'created_at', 'http_status', 'duration_ms', 'code'])
            .where(
              'delivery_id',
              'in',
              rows.map((row) => row.id),
            )
            .orderBy('number')
            .execute();
    return rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      eventType: row.event_type,
      sequence: Number(row.sequence),
      state: row.state as Delivery['state'],
      code: row.code as Delivery['code'],
      nextAttemptAt: isoOrNull(row.next_attempt_at),
      createdAt: iso(row.created_at),
      attempts: attempts
        .filter((attempt) => attempt.delivery_id === row.id)
        .map((attempt): DeliveryAttempt => ({
          number: attempt.number,
          at: iso(attempt.created_at),
          httpStatus: attempt.http_status,
          durationMs: attempt.duration_ms,
          code: attempt.code as DeliveryAttempt['code'],
        })),
    }));
  }

  /** A page of the log, newest first. The cursor is the last delivery of the page before. */
  async function listDeliveries({
    tx,
    input,
  }: Args<WebhookParams & { query: DeliveryQuery }>): Promise<DeliveryPage> {
    const { webhookId } = input.params;
    await readRow(tx, webhookId);
    const { state, cursor } = input.query;
    let query = selectDeliveries(tx, webhookId);
    if (state !== undefined) query = query.where('state', '=', state);
    if (cursor !== undefined) {
      const after = idSchema.safeParse(cursor);
      const last = after.success
        ? await connectDb(tx)
            .selectFrom(DELIVERY)
            .select('id')
            .where('id', '=', after.data)
            .where('webhook_id', '=', webhookId)
            .executeTakeFirst()
        : undefined;
      if (last === undefined) throw deps.refuse(400, connectRefusals.page);
      // Compared in the database, where a time keeps its microseconds.
      const lastId = last.id;
      query = query.where((eb) => {
        const at = eb
          .selectFrom(`${DELIVERY} as d`)
          .select('d.created_at')
          .where('d.id', '=', lastId);
        return eb.or([
          eb('created_at', '<', at),
          eb.and([eb('created_at', '=', at), eb('id', '<', lastId)]),
        ]);
      });
    }
    const rows = await readDeliveries(
      query
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(PAGE_SIZE + 1),
    );
    const page = rows.slice(0, PAGE_SIZE);
    return {
      deliveries: await withAttempts(tx, page),
      nextCursor: rows.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /**
   * Sends a delivery again, as a new delivery that names the one it repeats.
   * Refused once the outbox no longer keeps the event: the receiver can read
   * the record through the API.
   */
  async function resendDelivery({
    tx,
    context,
    input,
  }: Args<{ params: { webhookId: string; deliveryId: string } }>): Promise<Delivery> {
    if (deps.newSigningSecret === undefined) throw deps.refuse(409, connectRefusals.notSetUp);
    const { webhookId, deliveryId } = input.params;
    const webhook = await readRow(tx, webhookId, true);
    await clients.liveRow(tx, webhook.client_id);
    if (webhook.secret_rotated_at === null) throw deps.refuse(409, connectRefusals.noSecret);
    const db = connectDb(tx);
    const first = await db
      .selectFrom(DELIVERY)
      .select(['event_id', 'event_type', 'sequence'])
      .where('id', '=', deliveryId)
      .where('webhook_id', '=', webhookId)
      .executeTakeFirst();
    if (first === undefined) throw deps.notFound();
    const kept = await db
      .selectFrom('app.event_outbox')
      .select('id')
      .where('id', '=', first.event_id)
      .executeTakeFirst();
    if (kept === undefined) throw deps.refuse(409, connectRefusals.eventGone);
    const { id } = await db
      .insertInto(DELIVERY)
      .values({
        tenant_id: webhook.tenant_id,
        webhook_id: webhookId,
        event_id: first.event_id,
        event_type: first.event_type,
        sequence: first.sequence,
        resent_from: deliveryId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await deps.queueSend(tx, context, id);
    await context.audit.record({
      action: 'connect.webhook_delivery.resent',
      entityId: id,
      changes: {
        [`${DELIVERY}.webhook_id`]: { after: webhookId },
        [`${DELIVERY}.resent_from`]: { after: deliveryId },
      },
    });
    const made = await readDeliveries(selectDeliveries(tx, webhookId).where('id', '=', id));
    const [delivery] = await withAttempts(tx, made);
    if (delivery === undefined) throw deps.notFound();
    return delivery;
  }

  /** Answers a replayed create with the webhook as it reads now. */
  const replayWebhook = async ({ tx, id }: ReplayArgs<unknown>): Promise<Webhook> =>
    id === null ? Promise.reject(deps.notFound()) : toWebhook(await readRow(tx, id));

  return {
    listEventTypes,
    listWebhooks,
    getWebhook,
    createWebhook,
    updateWebhook,
    removeWebhook,
    rotateWebhookSecret,
    listDeliveries,
    resendDelivery,
    replayWebhook,
  };
}

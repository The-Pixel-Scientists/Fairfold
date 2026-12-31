// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending webhooks (ADR 0034, ADR 0044). Three jobs, each in one tenant's
// transaction as the worker:
//
// - the outbox consumer makes one delivery for each webhook that names the
//   event, once however often the relay sends it, and queues a send;
// - a send makes one attempt at one delivery, records what happened as a
//   code and a status, and queues the next attempt after the wait the
//   contracts give;
// - the sweep removes run-out tokens and codes, and delivery rows past
//   their 30 days.
//
// A send reads the webhook, its client and the event again at every
// attempt: a paused, switched off or removed webhook, a revoked client, a
// permission taken away, a module switched off or an event past its
// retention stops the delivery there, with a code. The message is the
// event's id, name, number, time and ids-only data, signed in the Standard
// Webhooks form. Nothing the receiver answers is read beyond its status.

import type { AuditChanges } from '@pixel-scientists/db';
import type { ErasureHold } from '@pixel-scientists/domain/platform/subject-access';

import {
  DEFAULT_KEEP_PROPOSALS_DAYS,
  DELIVERY_LOG_DAYS,
  DISABLE_AFTER_DAYS,
  MAX_ATTEMPTS,
  RETRY_WAITS_SECONDS,
  type ConnectAuditAction,
  type DeliveryCode,
  type WebhookEnvelope,
} from '../contracts/index.ts';
import { connectDb, type ConnectDb, type ListedEvent, type Tx } from './context.ts';

const WEBHOOK = 'connect.webhook';
const DELIVERY = 'connect.webhook_delivery';
const ATTEMPT = 'connect.webhook_attempt';
const DAY_MS = 86_400_000;

/** Why a request did not get an answer. */
export type PostFailure = Extract<
  DeliveryCode,
  'timeout' | 'connection_failed' | 'address_refused' | 'tls_failed'
>;

/** What came of one request: the receiver's status, or why there was none. */
export interface PostResult {
  readonly status: number | null;
  readonly failure: PostFailure | null;
  readonly durationMs: number;
}

/** One sealed signing secret and the message it signs. */
export interface SignRequest {
  readonly tenantId: string;
  readonly webhookId: string;
  readonly sealed: Buffer;
  readonly keyVersion: number;
  readonly id: string;
  /** Seconds since 1970. */
  readonly timestamp: number;
  readonly body: string;
}

/** What the worker passes in. `J` is its running job, which the module only hands back. */
export interface DeliveryDependencies<J> {
  /** The events a client may be sent, with the permission each needs. */
  readonly events: () => readonly ListedEvent[];
  /** One POST through the outbound dispatcher (ADR 0010), following no redirect and reading no body. */
  readonly post: (request: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
  }) => Promise<PostResult>;
  /** The signature of a message, as `v1,<base64>`. Undefined while the worker has no connect secret. */
  readonly sign: ((request: SignRequest) => string) | undefined;
  /** Queues an attempt at a delivery, in the job's transaction, at once or at `startAfter`. */
  readonly queueSend: (tx: Tx, job: J, deliveryId: string, startAfter?: Date) => Promise<void>;
  /** Records an audit event with the job as its actor. */
  readonly audit: (
    tx: Tx,
    job: J,
    event: {
      readonly action: ConnectAuditAction;
      readonly entityId: string;
      /** The person or organisation it is about, where it is about one. */
      readonly subjectPartyId?: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    },
  ) => Promise<void>;
  /** Whether a legal hold keeps what there is about any of these people (ADR 0070). */
  readonly held: ErasureHold<Tx>;
  /** A failure the operator must fix: the worker has no connect secret. */
  readonly notSetUp: () => Error;
  readonly now: () => Date;
}

async function moduleIsOn(db: ConnectDb): Promise<boolean> {
  const row = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'connect')
    .executeTakeFirst();
  return row?.enabled === true;
}

/** What an answer's status means: nothing wrong, a redirect (never followed) or a refusal. */
function codeOf(result: PostResult): DeliveryCode | null {
  if (result.failure !== null) return result.failure;
  const status = result.status ?? 0;
  if (status >= 200 && status < 300) return null;
  return status >= 300 && status < 400 ? 'redirect' : 'http_error';
}

/** When the attempt after attempt `number` is due, or null after the last. */
export function nextAttemptAt(number: number, now: Date): Date | null {
  const wait = RETRY_WAITS_SECONDS[number - 1];
  return number >= MAX_ATTEMPTS || wait === undefined
    ? null
    : new Date(now.getTime() + wait * 1000);
}

export function deliveryJobs<J>(deps: DeliveryDependencies<J>) {
  const listed = (type: string): ListedEvent | undefined =>
    deps.events().find(({ name }) => name === type);

  const hooks = (db: ConnectDb) =>
    db
      .selectFrom(`${WEBHOOK} as w`)
      .innerJoin('connect.api_client as c', (join) =>
        join.onRef('c.tenant_id', '=', 'w.tenant_id').onRef('c.id', '=', 'w.client_id'),
      );

  /** The outbox consumer: one delivery for each webhook the event is for. */
  async function onEvent(tx: Tx, job: J, data: { readonly eventId: string }): Promise<void> {
    const db = connectDb(tx);
    if (!(await moduleIsOn(db))) return;
    const event = await db
      .selectFrom('app.event_outbox')
      .select(['id', 'type', 'sequence', 'occurred_at'])
      .where('id', '=', data.eventId)
      .executeTakeFirst();
    if (event === undefined) return;
    const known = listed(event.type);
    if (known === undefined) return;

    const rows = await hooks(db)
      .select(['w.id', 'w.tenant_id', 'w.event_types', 'c.permissions'])
      .where('w.removed_at', 'is', null)
      .where('w.paused', '=', false)
      .where('w.disabled_at', 'is', null)
      .where('w.secret', 'is not', null)
      // A webhook hears of what happens after it was made, not of the months before.
      .where('w.created_at', '<=', event.occurred_at)
      .where('c.revoked_at', 'is', null)
      .orderBy('w.id')
      .execute();

    for (const hook of rows) {
      if (!hook.event_types.includes(event.type)) continue;
      const allowed = hook.permissions.includes(known.read);
      const made = await db
        .insertInto(DELIVERY)
        .values({
          tenant_id: hook.tenant_id,
          webhook_id: hook.id,
          event_id: event.id,
          event_type: event.type,
          sequence: event.sequence,
          ...(allowed ? {} : { state: 'skipped', code: 'permission_lost' satisfies DeliveryCode }),
        })
        // The relay delivers at least once: a second copy of the event makes nothing.
        .onConflict((conflict) =>
          conflict
            .columns(['tenant_id', 'webhook_id', 'event_id'])
            .where('resent_from', 'is', null)
            .doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (made !== undefined && allowed) await deps.queueSend(tx, job, made.id);
    }
  }

  /** One attempt at one delivery. */
  async function send(tx: Tx, job: J, data: { readonly deliveryId: string }): Promise<void> {
    const db = connectDb(tx);
    const delivery = await db
      .selectFrom(DELIVERY)
      .select(['id', 'tenant_id', 'webhook_id', 'event_id', 'event_type', 'state'])
      .where('id', '=', data.deliveryId)
      .forUpdate()
      .executeTakeFirst();
    // Settled already, or swept: a second copy of the job has nothing to do.
    if (delivery?.state !== 'pending') return;

    const settle = (state: 'delivered' | 'failed' | 'skipped', code: DeliveryCode | null) =>
      db
        .updateTable(DELIVERY)
        .set({ state, code, next_attempt_at: null })
        .where('id', '=', delivery.id)
        .execute();

    const hook = await hooks(db)
      .select([
        'w.id',
        'w.url',
        'w.paused',
        'w.disabled_at',
        'w.removed_at',
        'w.failing_since',
        'w.secret',
        'w.secret_key_version',
        'w.previous_secret',
        'w.previous_secret_key_version',
        'w.previous_secret_until',
        'c.permissions',
        'c.revoked_at',
      ])
      .where('w.id', '=', delivery.webhook_id)
      .executeTakeFirstOrThrow();
    if (
      hook.removed_at !== null ||
      hook.paused ||
      hook.disabled_at !== null ||
      hook.revoked_at !== null ||
      hook.secret === null ||
      hook.secret_key_version === null ||
      !(await moduleIsOn(db))
    ) {
      await settle('skipped', 'webhook_stopped');
      return;
    }
    const known = listed(delivery.event_type);
    if (known === undefined || !hook.permissions.includes(known.read)) {
      await settle('skipped', 'permission_lost');
      return;
    }
    const event = await db
      .selectFrom('app.event_outbox')
      .select(['id', 'type', 'sequence', 'payload', 'occurred_at'])
      .where('id', '=', delivery.event_id)
      .executeTakeFirst();
    if (event === undefined) {
      await settle('skipped', 'event_gone');
      return;
    }
    if (deps.sign === undefined) throw deps.notSetUp();

    const { made } = await db
      .selectFrom(ATTEMPT)
      .select((eb) => eb.fn.countAll<string>().as('made'))
      .where('delivery_id', '=', delivery.id)
      .executeTakeFirstOrThrow();
    const number = Number(made) + 1;
    if (number > MAX_ATTEMPTS) {
      await settle('failed', null);
      return;
    }

    const now = deps.now();
    const envelope: WebhookEnvelope = {
      id: event.id,
      type: event.type,
      sequence: Number(event.sequence),
      occurredAt: event.occurred_at.toISOString(),
      data: event.payload as WebhookEnvelope['data'],
    };
    const body = JSON.stringify(envelope);
    const timestamp = Math.floor(now.getTime() / 1000);
    const message = {
      tenantId: delivery.tenant_id,
      webhookId: hook.id,
      id: event.id,
      timestamp,
      body,
    };
    const signatures = [
      deps.sign({ ...message, sealed: hook.secret, keyVersion: hook.secret_key_version }),
    ];
    // For a day after a rotation the secret before it signs too, so a receiver can change over.
    if (
      hook.previous_secret !== null &&
      hook.previous_secret_key_version !== null &&
      hook.previous_secret_until !== null &&
      hook.previous_secret_until > now
    ) {
      signatures.push(
        deps.sign({
          ...message,
          sealed: hook.previous_secret,
          keyVersion: hook.previous_secret_key_version,
        }),
      );
    }

    const result = await deps.post({
      url: hook.url,
      headers: {
        'content-type': 'application/json',
        'webhook-id': event.id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signatures.join(' '),
      },
      body,
    });
    const code = codeOf(result);
    await db
      .insertInto(ATTEMPT)
      .values({
        tenant_id: delivery.tenant_id,
        delivery_id: delivery.id,
        number,
        http_status: result.status,
        duration_ms: Math.max(0, Math.round(result.durationMs)),
        code,
      })
      .execute();

    if (code === null) {
      await settle('delivered', null);
      if (hook.failing_since !== null) {
        await db
          .updateTable(WEBHOOK)
          .set({ failing_since: null })
          .where('id', '=', hook.id)
          .execute();
      }
      return;
    }

    if (hook.failing_since === null) {
      await db.updateTable(WEBHOOK).set({ failing_since: now }).where('id', '=', hook.id).execute();
    }
    const failingFor = now.getTime() - (hook.failing_since ?? now).getTime();
    if (failingFor >= DISABLE_AFTER_DAYS * DAY_MS) {
      // Nothing has got through for three days: stop, and leave an administrator to switch it back on.
      await db.updateTable(WEBHOOK).set({ disabled_at: now }).where('id', '=', hook.id).execute();
      await settle('failed', code);
      await deps.audit(tx, job, {
        action: 'connect.webhook.disabled',
        entityId: hook.id,
        changes: { 'connect.webhook.disabled_at': {} },
      });
      return;
    }
    const next = nextAttemptAt(number, now);
    if (next === null) {
      await settle('failed', code);
      return;
    }
    await db
      .updateTable(DELIVERY)
      .set({ code, next_attempt_at: next })
      .where('id', '=', delivery.id)
      .execute();
    await deps.queueSend(tx, job, delivery.id, next);
  }

  /**
   * Removes what has run out: a client's and an agent's tokens and codes
   * past their expiry, and delivery rows past the log's 30 days. A proposed
   * change nobody decided on in time is marked as run out, and a settled one
   * goes once the tenant's own time to keep it has passed (ADR 0082), unless
   * it is about somebody under a legal hold (ADR 0070).
   */
  async function sweep(tx: Tx, job: J): Promise<void> {
    const db = connectDb(tx);
    const now = deps.now();
    await db.deleteFrom('connect.api_token').where('expires_at', '<', now).execute();
    await db.deleteFrom('connect.agent_code').where('expires_at', '<', now).execute();
    await db.deleteFrom('connect.agent_token').where('expires_at', '<', now).execute();
    await db
      .deleteFrom(DELIVERY)
      .where('created_at', '<', new Date(now.getTime() - DELIVERY_LOG_DAYS * DAY_MS))
      .execute();
    const ranOut = await db
      .updateTable('connect.agent_proposal')
      .set({ state: 'expired' })
      .where('state', '=', 'waiting')
      .where('expires_at', '<=', now)
      .returning(['id', 'subject_party_id'])
      .execute();
    for (const { id, subject_party_id: partyId } of ranOut) {
      await deps.audit(tx, job, {
        action: 'connect.agent_proposal.settled',
        entityId: id,
        ...(partyId === null ? {} : { subjectPartyId: partyId }),
        changes: { 'connect.agent_proposal.state': { before: 'waiting', after: 'expired' } },
      });
    }
    const kept = await db
      .selectFrom('connect.agent_settings')
      .select('keep_proposals_days')
      .executeTakeFirst();
    const keepDays = kept?.keep_proposals_days ?? DEFAULT_KEEP_PROPOSALS_DAYS;
    const over = new Date(now.getTime() - keepDays * DAY_MS);
    const about = await db
      .selectFrom('connect.agent_proposal')
      .select('subject_party_id')
      .distinct()
      .where('settled_at', '<', over)
      .where('subject_party_id', 'is not', null)
      .orderBy('subject_party_id')
      .execute();
    const onHold: string[] = [];
    for (const { subject_party_id: partyId } of about) {
      if (partyId !== null && (await deps.held(tx, [partyId]))) onHold.push(partyId);
    }
    await db
      .deleteFrom('connect.agent_proposal')
      .where('settled_at', '<', over)
      .where((eb) =>
        onHold.length === 0
          ? eb.lit(true)
          : eb.or([eb('subject_party_id', 'is', null), eb('subject_party_id', 'not in', onHold)]),
      )
      .execute();
  }

  return { onEvent, send, sweep };
}

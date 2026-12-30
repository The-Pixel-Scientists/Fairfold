// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's worker jobs against the test database, as app_worker: the
// outbox consumer, one attempt at a delivery and the daily sweep, for two
// tenants. The receiver is a stand-in for `fetch`, so nothing leaves the
// process, and every value is invented.

import { createHmac, randomUUID } from 'node:crypto';

import { withTenant } from '@pixel-scientists/db';
import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import { MAX_ATTEMPTS, RETRY_WAITS_SECONDS } from '@pixel-scientists/connect/contracts';
import { applicationSubmitted } from '@pixel-scientists/grants/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings, withClient } from '../../../../packages/db/test/connect.ts';
import {
  attemptRow,
  clientRow,
  deliveryRow,
  tokenRow,
  webhookRow,
  withTriggerOff,
} from '../../../../packages/db/test/connect/fixtures.ts';
import { jobRows } from '../../../../packages/db/test/jobs/helpers.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { Secret, type ModuleSettings } from '../config.ts';
import { moduleDependencies } from '../modules.ts';
import { OutboundError } from '../outbound/errors.ts';
import { makeSigningSecret, signingKeys } from './connect-secrets.ts';
import { connectComposition } from './connect.ts';

vi.setConfig({ testTimeout: 60_000 });

const EVENT = applicationSubmitted.name;
const DAY_MS = 86_400_000;

const secret = {
  current: 1,
  versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
};
const keys = signingKeys(secret);
const settings: ModuleSettings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
  connect: { secret },
};

const { host, port, database: name, password } = databaseSettings('app_worker', 4);
const worker = createDatabase<unknown>({
  host,
  port,
  database: name,
  password,
  role: 'app_worker',
  maxConnections: 4,
  applicationName: 'tps-api-tests',
});
let sender: JobSender;

let a: TestTenant;
let b: TestTenant;
let off: TestTenant;
const tenantIds = (): string[] => [a.id, b.id, off.id];

beforeAll(async () => {
  [a, b, off] = await Promise.all([createTestTenant(), createTestTenant(), createTestTenant()]);
  await Promise.all([a, b].map((tenant) => switchModule(tenant, 'connect')));
  sender = await startJobSender(worker, () => undefined);
}, 120_000);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

afterAll(async () => {
  // A queued send left behind would stop migration 0185's rollback test.
  await withClient('migrator', (client) =>
    client.query('DELETE FROM pgboss.job WHERE name = ANY($1) AND data ->> $2 = ANY($3)', [
      ['connect.webhook_send', 'outbox.webhooks', 'connect.sweep'],
      'tenantId',
      tenantIds(),
    ]),
  );
  await stopJobSender(sender);
  await worker.destroy();
});

/** Runs the named connect job as the worker would, in the tenant, through the wrapper that checks its payload. */
async function work(queue: string, tenant: TestTenant, data: Record<string, unknown>) {
  const found = connectComposition(moduleDependencies({ jobs: sender, settings })).jobs?.find(
    (job) => job.queue.name === queue,
  );
  if (found === undefined) throw new Error(`No job for ${queue}.`);
  const id = randomUUID();
  const result = await runJob(
    { db: worker, sender, logger: { error: () => undefined } },
    defineHandler<unknown, z.ZodObject, 'tenant'>(found.queue, found.handler),
    { id, data: { ...data, tenantId: tenant.id, requestId: randomUUID(), causingUserId: null } },
  );
  return { id, result };
}

interface Parts {
  readonly member: string;
  readonly client: string;
  readonly webhook: string;
  /** The signing key a receiver would hold. */
  readonly key: Buffer;
  readonly url: string;
}

/** A client that may read applications, and a webhook of its own for the submitted event, with a signing secret. */
async function parts(tenant: TestTenant, change: { client?: Row; webhook?: Row } = {}) {
  const webhook = randomUUID();
  const made = makeSigningSecret(keys, { tenantId: tenant.id, webhookId: webhook });
  const url = `https://hooks.example.org/${randomUUID()}`;
  return asMigratorIn(tenant.id, async (client): Promise<Parts> => {
    const member = await addMember(client, tenant);
    const apiClient = await insertRow(
      client,
      'connect.api_client',
      clientRow(tenant, member, change.client),
    );
    await insertRow(
      client,
      'connect.webhook',
      webhookRow(tenant, apiClient, member, {
        id: webhook,
        url,
        event_types: [EVENT],
        secret: made.sealed,
        secret_key_version: made.keyVersion,
        secret_rotated_at: new Date(),
        ...change.webhook,
      }),
    );
    return {
      member,
      client: apiClient,
      webhook,
      key: Buffer.from(made.value.slice('whsec_'.length), 'base64'),
      url,
    };
  });
}

/** One submitted event in the tenant's outbox, numbered by the database; `expired` is already past its retention. */
async function addEvent(tenant: TestTenant, expired = false) {
  const applicationId = randomUUID();
  const insert = () =>
    rowsOf<{ id: string; sequence: string }>(
      tenant,
      `INSERT INTO app.event_outbox (tenant_id, id, type, payload, request_id, occurred_at, retain_until)
       VALUES (app.current_tenant_id(), gen_random_uuid(), $1, $2, gen_random_uuid(),
               now() - $3::interval, now() - $3::interval + interval '90 days')
       RETURNING id, sequence`,
      [EVENT, JSON.stringify({ applicationId }), expired ? '91 days' : '0 days'],
    );
  const trigger = (state: 'DISABLE' | 'ENABLE') =>
    withClient('migrator', (client) =>
      client.query(`ALTER TABLE app.event_outbox ${state} TRIGGER set_event_retention`),
    );
  if (expired) await trigger('DISABLE');
  const [row] = await insert().finally(() => (expired ? trigger('ENABLE') : undefined));
  if (row === undefined) throw new Error('The event was not added.');
  return { eventId: row.id, sequence: Number(row.sequence), applicationId };
}

interface DeliveryRow {
  id: string;
  webhook_id: string;
  state: string;
  code: string | null;
  next_attempt_at: Date | null;
}
const deliveries = (tenant: TestTenant, webhook: string) =>
  rowsOf<DeliveryRow>(
    tenant,
    `SELECT id, webhook_id, state, code, next_attempt_at
       FROM connect.webhook_delivery WHERE webhook_id = $1 ORDER BY created_at, id`,
    [webhook],
  );
const attempts = (tenant: TestTenant, delivery: string) =>
  rowsOf<{ number: number; http_status: number | null; code: string | null }>(
    tenant,
    'SELECT number, http_status, code FROM connect.webhook_attempt WHERE delivery_id = $1 ORDER BY number',
    [delivery],
  );
const webhookState = async (tenant: TestTenant, webhook: string) =>
  (
    await rowsOf<{ failing_since: Date | null; disabled_at: Date | null }>(
      tenant,
      'SELECT failing_since, disabled_at FROM connect.webhook WHERE id = $1',
      [webhook],
    )
  )[0];
const queuedSends = (delivery: string) =>
  jobRows(`name = 'connect.webhook_send' AND data ->> 'deliveryId' = $1`, [delivery]);

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
  readonly body: string;
}

/** Stands in for the receiver: answers each request with the next status, or fails with the next error. */
function receiver(...answers: (number | Error)[]) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    sent.push({ url, init, body: typeof init.body === 'string' ? init.body : '' });
    const next = answers.shift() ?? 204;
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(new Response(null, { status: next }));
  });
  return sent;
}

/** A pending delivery of a new event to a new webhook, as the consumer makes it. */
async function pending(
  tenant: TestTenant,
  change: Parameters<typeof parts>[1] & { expired?: boolean } = {},
) {
  const made = await parts(tenant, change);
  const event = await addEvent(tenant, change.expired);
  // A webhook hears only of what came after it, so an old event needs an old webhook.
  if (change.expired === true)
    await rowsOf(
      tenant,
      `UPDATE connect.webhook SET created_at = now() - interval '1 year' WHERE id = $1`,
      [made.webhook],
    );
  await work('outbox.webhooks', tenant, { eventId: event.eventId, sequence: event.sequence });
  const [delivery] = await deliveries(tenant, made.webhook);
  if (delivery === undefined) throw new Error('The consumer made no delivery.');
  return { ...made, ...event, delivery };
}

const sendNow = (tenant: TestTenant, delivery: string) =>
  work('connect.webhook_send', tenant, { deliveryId: delivery });

describe('the outbox consumer', () => {
  it('makes one delivery for each webhook that names the event, once, and queues its send', async () => {
    const first = await parts(a);
    const other = await parts(a, { webhook: { event_types: ['grants.decision_released.v1'] } });
    const event = await addEvent(a);
    const job = { eventId: event.eventId, sequence: event.sequence };

    expect((await work('outbox.webhooks', a, job)).result).toMatchObject({ status: 'completed' });
    // The relay delivers at least once.
    await work('outbox.webhooks', a, job);

    const made = await deliveries(a, first.webhook);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ state: 'pending', code: null });
    expect(await queuedSends(made[0]?.id ?? '')).toHaveLength(1);
    expect(await deliveries(a, other.webhook)).toEqual([]);
  });

  it('sends a new webhook nothing that happened before it was made', async () => {
    const event = await addEvent(a);
    const { webhook } = await parts(a);

    await work('outbox.webhooks', a, { eventId: event.eventId, sequence: event.sequence });

    expect(await deliveries(a, webhook)).toEqual([]);
  });

  it('makes nothing for a paused webhook, a webhook with no secret, a revoked client or a tenant with connect off', async () => {
    const paused = await parts(a, { webhook: { paused: true } });
    const bare = await parts(a, {
      webhook: { secret: null, secret_key_version: null, secret_rotated_at: null },
    });
    const revoked = await parts(a);
    await rowsOf(a, 'UPDATE connect.api_client SET revoked_at = now() WHERE id = $1', [
      revoked.client,
    ]);
    const event = await addEvent(a);
    await work('outbox.webhooks', a, { eventId: event.eventId, sequence: event.sequence });
    for (const { webhook } of [paused, bare, revoked]) {
      expect(await deliveries(a, webhook)).toEqual([]);
    }

    const offParts = await parts(off);
    const offEvent = await addEvent(off);
    await work('outbox.webhooks', off, { eventId: offEvent.eventId, sequence: offEvent.sequence });
    expect(await deliveries(off, offParts.webhook)).toEqual([]);
  });

  it('records a skipped delivery when the client may no longer read the event, and never reads another tenant', async () => {
    const lost = await parts(a, { client: { permissions: ['crm.records.read'] } });
    const event = await addEvent(a);
    const job = { eventId: event.eventId, sequence: event.sequence };
    await work('outbox.webhooks', a, job);
    const [skipped] = await deliveries(a, lost.webhook);
    expect(skipped).toMatchObject({ state: 'skipped', code: 'permission_lost' });
    expect(await queuedSends(skipped?.id ?? '')).toEqual([]);

    // Tenant B's worker transaction cannot see tenant A's event, so its webhooks get nothing.
    const theirs = await parts(b);
    await work('outbox.webhooks', b, job);
    expect(await deliveries(b, theirs.webhook)).toEqual([]);
  });
});

describe('one attempt at a delivery', () => {
  it('posts the signed ids-only message and settles the delivery', async () => {
    const made = await pending(a);
    const sent = receiver(204);

    expect((await sendNow(a, made.delivery.id)).result).toMatchObject({ status: 'completed' });

    expect(sent).toHaveLength(1);
    const [{ url, init, body } = { url: '', init: {}, body: '' }] = sent;
    expect(url).toBe(made.url);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(JSON.parse(body)).toEqual({
      id: made.eventId,
      type: EVENT,
      sequence: made.sequence,
      occurredAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as string,
      data: { applicationId: made.applicationId },
    });
    const headers = init.headers as Record<string, string>;
    expect(headers['webhook-id']).toBe(made.eventId);
    const timestamp = headers['webhook-timestamp'] ?? '';
    expect(Math.abs(Date.now() / 1000 - Number(timestamp))).toBeLessThan(60);
    // A receiver recomputes the signature with its copy of the secret.
    const mac = createHmac('sha256', made.key).update(`${made.eventId}.${timestamp}.${body}`);
    expect(headers['webhook-signature']).toBe(`v1,${mac.digest('base64')}`);

    expect(await deliveries(a, made.webhook)).toMatchObject([
      { state: 'delivered', code: null, next_attempt_at: null },
    ]);
    expect(await attempts(a, made.delivery.id)).toEqual([
      { number: 1, http_status: 204, code: null },
    ]);

    // A second copy of the job finds the delivery settled and sends nothing.
    await sendNow(a, made.delivery.id);
    expect(sent).toHaveLength(1);
  });

  it('records a refusal, waits a minute for the next attempt, and clears the failure when one gets through', async () => {
    const made = await pending(a);
    const sent = receiver(
      500,
      new TypeError('fetch failed', { cause: new OutboundError('address_refused') }),
      302,
      200,
    );

    await sendNow(a, made.delivery.id);
    const [first] = await deliveries(a, made.webhook);
    expect(first).toMatchObject({ state: 'pending', code: 'http_error' });
    const wait = (first?.next_attempt_at?.getTime() ?? 0) - Date.now();
    expect(wait).toBeGreaterThan(30_000);
    expect(wait).toBeLessThan(90_000);
    expect((await webhookState(a, made.webhook))?.failing_since).not.toBeNull();
    // The consumer's send and the retry.
    expect(await queuedSends(made.delivery.id)).toHaveLength(2);

    await sendNow(a, made.delivery.id);
    await sendNow(a, made.delivery.id);
    await sendNow(a, made.delivery.id);
    expect(sent).toHaveLength(4);
    expect(await attempts(a, made.delivery.id)).toEqual([
      { number: 1, http_status: 500, code: 'http_error' },
      { number: 2, http_status: null, code: 'address_refused' },
      { number: 3, http_status: 302, code: 'redirect' },
      { number: 4, http_status: 200, code: null },
    ]);
    expect(await deliveries(a, made.webhook)).toMatchObject([{ state: 'delivered', code: null }]);
    expect(await webhookState(a, made.webhook)).toEqual({ failing_since: null, disabled_at: null });
  });

  it('signs with the secret before a rotation too, for a day', async () => {
    const made = await pending(a);
    const before = makeSigningSecret(keys, { tenantId: a.id, webhookId: made.webhook });
    await withTriggerOff('webhook', 'keep_webhook', () =>
      rowsOf(
        a,
        `UPDATE connect.webhook
            SET previous_secret = $2, previous_secret_key_version = $3,
                previous_secret_until = now() + interval '1 hour'
          WHERE id = $1`,
        [made.webhook, before.sealed, before.keyVersion],
      ),
    );
    const sent = receiver(204);
    await sendNow(a, made.delivery.id);
    const headers = sent[0]?.init.headers as Record<string, string>;
    const signatures = (headers['webhook-signature'] ?? '').split(' ');
    expect(signatures).toHaveLength(2);
    const key = Buffer.from(before.value.slice('whsec_'.length), 'base64');
    const mac = createHmac('sha256', key).update(
      `${made.eventId}.${headers['webhook-timestamp'] ?? ''}.${sent[0]?.body ?? ''}`,
    );
    expect(signatures[1]).toBe(`v1,${mac.digest('base64')}`);
  });

  it('stops at a webhook paused since, a permission taken away and an event past its retention, with a code', async () => {
    const sent = receiver();
    const paused = await pending(a);
    const lost = await pending(a);
    // The retention purge removes an event only once it is past its 90 days.
    const gone = await pending(a, { expired: true });
    await rowsOf(a, 'UPDATE connect.webhook SET paused = true WHERE id = $1', [paused.webhook]);
    await rowsOf(
      a,
      `UPDATE connect.api_client SET permissions = '{crm.records.read}' WHERE id = $1`,
      [lost.client],
    );
    await withTenant(worker, trustedTenantId(a.id), (trx) =>
      trx
        .$extendTables<{ 'app.event_outbox': { id: string } }>()
        .deleteFrom('app.event_outbox')
        .where('id', '=', gone.eventId)
        .execute(),
    );

    await sendNow(a, paused.delivery.id);
    await sendNow(a, lost.delivery.id);
    await sendNow(a, gone.delivery.id);

    expect(sent).toEqual([]);
    // Each webhook was also sent the later events; these are the three made first.
    const settled = async ({ webhook, delivery }: typeof paused) =>
      (await deliveries(a, webhook)).find(({ id }) => id === delivery.id);
    expect(await settled(paused)).toMatchObject({ state: 'skipped', code: 'webhook_stopped' });
    expect(await settled(lost)).toMatchObject({ state: 'skipped', code: 'permission_lost' });
    expect(await settled(gone)).toMatchObject({ state: 'skipped', code: 'event_gone' });
  });

  it('switches a webhook off after three days of failures, and says so in the audit log as the job', async () => {
    const made = await pending(a);
    receiver(503, 503);
    await sendNow(a, made.delivery.id);
    expect((await webhookState(a, made.webhook))?.disabled_at).toBeNull();

    // Only the clock the job reads moves; the database keeps its own.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * DAY_MS + 60_000 });
    const { id: jobId } = await sendNow(a, made.delivery.id);
    vi.useRealTimers();

    expect((await webhookState(a, made.webhook))?.disabled_at).not.toBeNull();
    expect(await deliveries(a, made.webhook)).toMatchObject([
      { state: 'failed', code: 'http_error', next_attempt_at: null },
    ]);
    const audit = await rowsOf<{ actor_kind: string; job_id: string | null }>(
      a,
      `SELECT actor_kind, job_id FROM app.audit_event
        WHERE action = 'connect.webhook.disabled' AND entity_id = $1`,
      [made.webhook],
    );
    expect(audit).toEqual([{ actor_kind: 'system', job_id: jobId }]);

    // Nothing more goes to it until an administrator switches it back on.
    const event = await addEvent(a);
    await work('outbox.webhooks', a, { eventId: event.eventId, sequence: event.sequence });
    expect(await deliveries(a, made.webhook)).toHaveLength(1);
  });

  it('tries eight times in all, a minute, 5 and 30 minutes, then 2, 6, 12 and 24 hours apart, and then stops', async () => {
    expect(MAX_ATTEMPTS).toBe(8);
    expect(RETRY_WAITS_SECONDS).toEqual([60, 300, 1800, 7200, 21_600, 43_200, 86_400]);
    const made = await pending(a);
    const sent = receiver(...Array.from({ length: 9 }, () => 500));

    // The clock the job reads is moved to each attempt's time, as the queue would wait for it.
    let now = Date.now();
    for (let number = 1; number <= MAX_ATTEMPTS; number += 1) {
      vi.useFakeTimers({ toFake: ['Date'], now });
      await sendNow(a, made.delivery.id);
      vi.useRealTimers();
      const [delivery] = await deliveries(a, made.webhook);
      const wait = RETRY_WAITS_SECONDS[number - 1];
      if (wait === undefined) {
        expect(delivery, `attempt ${number}`).toMatchObject({
          state: 'failed',
          code: 'http_error',
          next_attempt_at: null,
        });
      } else {
        expect(delivery, `attempt ${number}`).toMatchObject({ state: 'pending' });
        const due = (delivery?.next_attempt_at?.getTime() ?? 0) - now;
        expect(Math.abs(due - wait * 1000), `wait after attempt ${number}`).toBeLessThan(5000);
        now += wait * 1000;
      }
      // One send queued by the consumer, and one for each attempt that is to follow: never more.
      expect(await queuedSends(made.delivery.id), `sends after attempt ${number}`).toHaveLength(
        Math.min(number + 1, MAX_ATTEMPTS),
      );
    }
    // All eight fit inside the three days that switch a webhook off.
    expect((await webhookState(a, made.webhook))?.disabled_at).toBeNull();
    expect((await attempts(a, made.delivery.id)).map((attempt) => attempt.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);

    // A job that runs again finds the delivery settled.
    await sendNow(a, made.delivery.id);
    expect(sent).toHaveLength(MAX_ATTEMPTS);
  });

  it('works through a backlog of 3,000 events to one webhook: each sent once, in the order they happened', async () => {
    const made = await parts(a);
    const count = 3000;
    const added = await rowsOf<{ id: string; sequence: string }>(
      a,
      `INSERT INTO app.event_outbox (tenant_id, id, type, payload, request_id, occurred_at, retain_until)
       SELECT app.current_tenant_id(), gen_random_uuid(), $1,
              jsonb_build_object('applicationId', gen_random_uuid()), gen_random_uuid(),
              now(), now() + interval '90 days'
         FROM generate_series(1, $2::int)
       RETURNING id, sequence`,
      [EVENT, count],
    );
    const events = added
      .map((row) => ({ id: row.id, sequence: Number(row.sequence) }))
      .sort((one, other) => one.sequence - other.sequence);
    expect(events).toHaveLength(count);

    // The relay hands events over in sequence order; a second copy of an event makes nothing new.
    for (const event of events) {
      await work('outbox.webhooks', a, { eventId: event.id, sequence: event.sequence });
    }
    const [repeated] = events;
    if (repeated === undefined) throw new Error('No event was added.');
    await work('outbox.webhooks', a, { eventId: repeated.id, sequence: repeated.sequence });
    const waiting = await deliveries(a, made.webhook);
    expect(waiting).toHaveLength(count);

    const sent = receiver();
    for (const delivery of waiting) await sendNow(a, delivery.id);

    // One request an event, no more, and in the order the events happened.
    expect(sent).toHaveLength(count);
    const ids = sent.map(({ init }) => (init.headers as Record<string, string>)['webhook-id']);
    expect(ids).toEqual(events.map((event) => event.id));
    const sequences = sent.map(({ body }) => (JSON.parse(body) as { sequence: number }).sequence);
    expect(sequences).toEqual(events.map((event) => event.sequence));
    const settled = await rowsOf<{ state: string; deliveries: string; attempts: string }>(
      a,
      `SELECT d.state, count(DISTINCT d.id) AS deliveries, count(t.delivery_id) AS attempts
         FROM connect.webhook_delivery d
         LEFT JOIN connect.webhook_attempt t ON t.delivery_id = d.id
        WHERE d.webhook_id = $1 GROUP BY d.state`,
      [made.webhook],
    );
    expect(settled).toEqual([
      { state: 'delivered', deliveries: String(count), attempts: String(count) },
    ]);
    expect((await webhookState(a, made.webhook))?.failing_since).toBeNull();
  }, 600_000);

  it('asks a receiver that is down once for each waiting event, and queues one retry each', async () => {
    const made = await parts(a);
    const count = 200;
    const added = await rowsOf<{ id: string; sequence: string }>(
      a,
      `INSERT INTO app.event_outbox (tenant_id, id, type, payload, request_id, occurred_at, retain_until)
       SELECT app.current_tenant_id(), gen_random_uuid(), $1,
              jsonb_build_object('applicationId', gen_random_uuid()), gen_random_uuid(),
              now(), now() + interval '90 days'
         FROM generate_series(1, $2::int)
       RETURNING id, sequence`,
      [EVENT, count],
    );
    for (const row of added) {
      await work('outbox.webhooks', a, { eventId: row.id, sequence: Number(row.sequence) });
    }
    const waiting = await deliveries(a, made.webhook);
    const sent = receiver(...Array.from({ length: count * 2 }, () => 503));
    for (const delivery of waiting) await sendNow(a, delivery.id);

    expect(sent).toHaveLength(count);
    const after = await deliveries(a, made.webhook);
    expect(after.every(({ state, code }) => state === 'pending' && code === 'http_error')).toBe(
      true,
    );
    // Every retry waits a minute from its own failure: none is due at once.
    const soonest = Math.min(...after.map((row) => row.next_attempt_at?.getTime() ?? 0));
    expect(soonest - Date.now()).toBeGreaterThan(30_000);
    const queued = await jobRows(
      `name = 'connect.webhook_send' AND data ->> 'deliveryId' = ANY($1)`,
      [after.map(({ id }) => id)],
    );
    expect(queued).toHaveLength(count * 2);
  }, 300_000);

  it("does nothing with another tenant's delivery", async () => {
    const made = await pending(a);
    const sent = receiver();
    await sendNow(b, made.delivery.id);
    expect(sent).toEqual([]);
    expect(await deliveries(a, made.webhook)).toMatchObject([{ state: 'pending' }]);
  });
});

describe('the daily sweep', () => {
  it('removes run-out tokens and delivery rows past 30 days with their attempts, in its own tenant only', async () => {
    const mine = await parts(a);
    const theirs = await parts(b);
    const aged = { created_at: new Date(Date.now() - 31 * DAY_MS) };
    const old = (tenant: TestTenant, webhook: string) =>
      withTriggerOff('webhook_delivery', 'set_created_at', () =>
        asMigratorIn(tenant.id, async (client) => {
          const id = await insertRow(
            client,
            'connect.webhook_delivery',
            deliveryRow(tenant, webhook, { ...aged, state: 'delivered' }),
          );
          await insertRow(client, 'connect.webhook_attempt', attemptRow(tenant, id));
          return id;
        }),
      );
    const mineOld = await old(a, mine.webhook);
    const theirsOld = await old(b, theirs.webhook);
    const fresh = await asMigratorIn(a.id, (client) =>
      insertRow(client, 'connect.webhook_delivery', deliveryRow(a, mine.webhook)),
    );
    const [expired, live] = await withTriggerOff('api_token', 'set_token_times', () =>
      asMigratorIn(a.id, async (client) => [
        await insertRow(
          client,
          'connect.api_token',
          tokenRow(a, mine.client, { expires_at: new Date(Date.now() - 60_000) }),
        ),
        await insertRow(
          client,
          'connect.api_token',
          tokenRow(a, mine.client, { expires_at: new Date(Date.now() + 600_000) }),
        ),
      ]),
    );

    expect((await work('connect.sweep', a, { slot: randomUUID() })).result).toMatchObject({
      status: 'completed',
    });

    expect((await deliveries(a, mine.webhook)).map(({ id }) => id)).toEqual([fresh]);
    expect(await attempts(a, mineOld)).toEqual([]);
    expect((await deliveries(b, theirs.webhook)).map(({ id }) => id)).toEqual([theirsOld]);
    const tokens = await rowsOf<{ id: string }>(
      a,
      'SELECT id FROM connect.api_token WHERE client_id = $1',
      [mine.client],
    );
    expect(tokens.map(({ id }) => id)).toEqual([live]);
    expect(expired).not.toBe(live);
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's routes through the whole API against the test database, as
// app_api: sessions, the policy, the module switch, step-up, row-level
// security, replays and the audit log, for two tenants.

import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createTestTenant } from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig, Secret, type ModuleSettings } from '../config.ts';
import { openDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { readCredential } from './connect-secrets.ts';
import { connectComposition } from './connect.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const { database: settings } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41139',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const auth = testAuth();
const jobs = await database.startJobs(() => undefined);

const noModuleSettings: ModuleSettings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};
const build = (moduleSettings: ModuleSettings) =>
  buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants, jobs, settings: moduleSettings }, [
      connectComposition,
    ]),
  });
const api = await build({
  ...noModuleSettings,
  connect: {
    secret: {
      current: 1,
      versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
    },
  },
});
/** The same API on a server with no connect secret. */
const bare = await build(noModuleSettings);

type Tenant = Awaited<ReturnType<typeof createTestTenant>>;

let tenantA: Tenant;
let tenantB: Tenant;
let tenantOff: Tenant;
let adminA: Member;
let managerA: Member;
let adminB: Member;
let adminOff: Member;

beforeAll(async () => {
  [tenantA, tenantB, tenantOff] = await Promise.all([
    createTestTenant(),
    createTestTenant(),
    createTestTenant(),
  ]);
  adminA = await addMember(tenantA, 'console', 'tenant_admin');
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  adminB = await addMember(tenantB, 'console', 'tenant_admin');
  adminOff = await addMember(tenantOff, 'console', 'tenant_admin');
  await switchModule(tenantA, 'connect');
  await switchModule(tenantB, 'connect');
}, 60_000);

afterAll(async () => {
  await api.close();
  await bare.close();
  await database.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** A request as `member`, with an idempotency key on a POST and a recent sign-in unless told not. */
const send = (
  member: Member,
  method: Method,
  url: string,
  payload?: unknown,
  { key = randomUUID(), recent = true, app = api } = {},
) =>
  app.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...(method === 'POST' ? { 'idempotency-key': key } : {}),
      ...auth.as({
        app: member.app,
        session: testSession({
          app: member.app,
          userId: member.userId,
          tenant: member.tenant.id,
          recentAuthAt: recent ? new Date() : null,
        }),
      }),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

async function answer<T>(response: ReturnType<typeof send>, status = 200): Promise<T> {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  return answered.json<T>();
}

interface Client {
  id: string;
  name: string;
  permissions: string[];
  ceiling: string;
  revokedAt: string | null;
  secrets: { id: string; revokedAt: string | null; expiresAt: string }[];
}
interface NewSecret {
  id: string;
  secret: string;
}
interface Webhook {
  id: string;
  status: string;
  eventTypes: string[];
  secretRotatedAt: string | null;
}

const clientBody = (change: Record<string, unknown> = {}) => ({
  name: `Synthetic finance system ${randomUUID()}`,
  permissions: ['grants.applications.read'],
  ceiling: 'internal',
  ...change,
});
const newClient = (member: Member, change: Record<string, unknown> = {}) =>
  answer<Client>(send(member, 'POST', '/console/api-clients', clientBody(change)), 201);
const webhookBody = (clientId: string, change: Record<string, unknown> = {}) => ({
  clientId,
  url: `https://hooks.example.org/${randomUUID()}`,
  eventTypes: ['grants.decision_released.v1'],
  ...change,
});
const newWebhook = (member: Member, clientId: string, change: Record<string, unknown> = {}) =>
  answer<Webhook>(send(member, 'POST', '/console/webhooks', webhookBody(clientId, change)), 201);

describe('who may reach the connect routes', () => {
  it('refuses a member without the permission', async () => {
    for (const [method, url, body] of [
      ['GET', '/console/api-clients'],
      ['POST', '/console/api-clients', clientBody()],
      ['GET', '/console/webhooks'],
      ['GET', '/console/webhook-event-types'],
      ['POST', `/console/webhooks/${randomUUID()}/secret`],
    ] as const) {
      const refused = await send(managerA, method, url, body);
      expect(refused.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('answers 404 for a tenant with the tool off, and 401 with no session', async () => {
    expect((await send(adminOff, 'GET', '/console/api-clients')).statusCode).toBe(404);
    expect((await send(adminOff, 'POST', '/console/api-clients', clientBody())).statusCode).toBe(
      404,
    );
    const signedOut = await api.inject({ method: 'GET', url: '/api/console/webhooks' });
    expect(signedOut.statusCode).toBe(401);
  });

  it('asks for a recent sign-in before anything changes, and not to read', async () => {
    const stale = { recent: false };
    expect((await send(adminA, 'GET', '/console/api-clients', undefined, stale)).statusCode).toBe(
      200,
    );
    for (const [method, url, body] of [
      ['POST', '/console/api-clients', clientBody()],
      ['POST', `/console/api-clients/${randomUUID()}/secrets`],
      ['POST', '/console/webhooks', webhookBody(randomUUID())],
      ['DELETE', `/console/webhooks/${randomUUID()}`],
    ] as const) {
      const refused = await send(adminA, method, url, body, stale);
      expect(refused.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});

describe('API clients', () => {
  it('are made, replayed, changed and listed in their own tenant only', async () => {
    const key = randomUUID();
    const body = clientBody();
    const made = await answer<Client>(
      send(adminA, 'POST', '/console/api-clients', body, { key }),
      201,
    );
    expect(made).toMatchObject({ ...body, revokedAt: null, secrets: [] });
    const again = await answer<Client>(
      send(adminA, 'POST', '/console/api-clients', body, { key }),
      201,
    );
    expect(again.id).toBe(made.id);

    const changed = await answer<Client>(
      send(adminA, 'PUT', `/console/api-clients/${made.id}`, {
        ...body,
        permissions: ['grants.applications.read', 'party.records.read'],
        ceiling: 'personal',
      }),
    );
    expect(changed.permissions).toEqual(['grants.applications.read', 'party.records.read']);

    const listed = await answer<{ clients: Client[] }>(send(adminA, 'GET', '/console/api-clients'));
    expect(listed.clients.map((client) => client.id)).toContain(made.id);
    const others = await answer<{ clients: Client[] }>(send(adminB, 'GET', '/console/api-clients'));
    expect(others.clients.map((client) => client.id)).not.toContain(made.id);
    expectLooksMissing(
      await send(adminB, 'GET', `/console/api-clients/${made.id}`),
      await send(adminB, 'GET', `/console/api-clients/${randomUUID()}`),
    );
    expect((await send(adminB, 'PUT', `/console/api-clients/${made.id}`, body)).statusCode).toBe(
      404,
    );

    const [created] = (await events(tenantA, 'connect.api_client.created')).filter(
      (event) => event.entity_id === made.id,
    );
    expect(created?.actor_id).toBe(adminA.membershipId);
    const [change] = (await events(tenantA, 'connect.api_client.changed')).filter(
      (event) => event.entity_id === made.id,
    );
    expect(change?.changes).toEqual({
      'connect.api_client.permissions': {
        before: ['grants.applications.read'],
        after: ['grants.applications.read', 'party.records.read'],
      },
      'connect.api_client.ceiling': { before: 'internal', after: 'personal' },
    });
  });

  it('take only what a client may hold, and a name no other client in use has', async () => {
    for (const permissions of [[], ['grants.decisions.record'], ['connect.clients.manage']]) {
      const refused = await send(
        adminA,
        'POST',
        '/console/api-clients',
        clientBody({ permissions }),
      );
      expect(refused.statusCode, permissions.join()).toBe(400);
    }
    const made = await newClient(adminA);
    const taken = await send(
      adminA,
      'POST',
      '/console/api-clients',
      clientBody({ name: made.name.toUpperCase() }),
    );
    expect(taken.statusCode).toBe(409);
    expect(taken.json<{ detail: string }>().detail).toContain('already has this name');
  });

  it('get a secret shown once and kept as a hash, two at a time', async () => {
    const made = await newClient(adminA);
    const url = `/console/api-clients/${made.id}/secrets`;
    const first = await answer<NewSecret>(send(adminA, 'POST', url));
    expect(readCredential('secret', first.secret)?.tenantId).toBe(tenantA.id);
    const stored = await rowsOf<{ secret_hash: Buffer }>(
      tenantA,
      'SELECT secret_hash FROM connect.api_client_secret WHERE id = $1',
      [first.id],
    );
    expect(stored[0]?.secret_hash.equals(createHash('sha256').update(first.secret).digest())).toBe(
      true,
    );
    const read = await send(adminA, 'GET', `/console/api-clients/${made.id}`);
    expect(read.body).not.toContain(first.secret);
    expect(read.json<Client>().secrets.map((secret) => secret.id)).toEqual([first.id]);

    await answer<NewSecret>(send(adminA, 'POST', url));
    const third = await send(adminA, 'POST', url);
    expect(third.statusCode).toBe(409);
    expect(third.json<{ detail: string }>().detail).toContain('2 secrets in use');

    expect((await send(adminA, 'DELETE', `${url}/${first.id}`)).statusCode).toBe(204);
    expect((await send(adminA, 'DELETE', `${url}/${first.id}`)).statusCode).toBe(204);
    expect((await send(adminB, 'DELETE', `${url}/${first.id}`)).statusCode).toBe(404);
    await answer<NewSecret>(send(adminA, 'POST', url));

    const audited = await events(tenantA, 'connect.api_client_secret.created');
    expect(JSON.stringify(audited)).not.toContain(first.secret);
    expect(
      (await events(tenantA, 'connect.api_client_secret.revoked')).map((e) => e.entity_id),
    ).toEqual([first.id]);
  });

  it('are revoked for good, with their secrets', async () => {
    const made = await newClient(adminA);
    await answer<NewSecret>(send(adminA, 'POST', `/console/api-clients/${made.id}/secrets`));
    const revoked = await answer<Client>(
      send(adminA, 'POST', `/console/api-clients/${made.id}/revoke`),
    );
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.secrets.every((secret) => secret.revokedAt !== null)).toBe(true);
    // Again changes nothing.
    await answer<Client>(send(adminA, 'POST', `/console/api-clients/${made.id}/revoke`));
    expect(
      (await events(tenantA, 'connect.api_client.revoked')).filter(
        (event) => event.entity_id === made.id,
      ),
    ).toHaveLength(1);
    for (const [method, url, body] of [
      ['PUT', `/console/api-clients/${made.id}`, clientBody()],
      ['POST', `/console/api-clients/${made.id}/secrets`],
      ['POST', '/console/webhooks', webhookBody(made.id)],
    ] as const) {
      const refused = await send(adminA, method, url, body);
      expect(refused.statusCode, `${method} ${url}`).toBe(409);
    }
    // Its name is free again.
    await newClient(adminA, { name: made.name });
  });
});

describe('webhooks', () => {
  it('list only the events a client could be sent', async () => {
    const { eventTypes } = await answer<{ eventTypes: { name: string; read: string }[] }>(
      send(adminA, 'GET', '/console/webhook-event-types'),
    );
    expect(eventTypes).toEqual([
      { name: 'grants.application_submitted.v1', read: 'grants.applications.read' },
      { name: 'grants.decision_released.v1', read: 'grants.applications.read' },
    ]);
  });

  it('name only events the server defines and the client may read', async () => {
    const reader = await newClient(adminA, { permissions: ['party.records.read'] });
    const refused = await send(adminA, 'POST', '/console/webhooks', webhookBody(reader.id));
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toContain('may not read');

    const client = await newClient(adminA);
    for (const eventTypes of [['grants.made_up.v1'], ['assure.screening_match_found.v1']]) {
      const unknown = await send(
        adminA,
        'POST',
        '/console/webhooks',
        webhookBody(client.id, { eventTypes }),
      );
      expect(unknown.statusCode, eventTypes.join()).toBe(400);
    }
    for (const url of ['http://hooks.example.org/a', 'https://user:pass@hooks.example.org/a']) {
      const bad = await send(adminA, 'POST', '/console/webhooks', webhookBody(client.id, { url }));
      expect(bad.statusCode, url).toBe(400);
    }
    const foreign = await newClient(adminB);
    const notTheirs = await send(adminA, 'POST', '/console/webhooks', webhookBody(foreign.id));
    expect(notTheirs.statusCode).toBe(400);
  });

  it('take only an address a delivery could reach, said at the field when the webhook is made or moved', async () => {
    const client = await newClient(adminA);
    const words =
      'Enter an address on the public internet. Fairfold cannot send to a private network or to this server.';
    for (const url of [
      'https://127.0.0.1/hook',
      'https://10.0.0.5/x',
      'https://192.168.1.20:8443/x',
      'https://[::1]/x',
      'https://[fd00::1]/x',
      'https://169.254.169.254/latest',
      'https://2130706433/x',
      'https://localhost/x',
      'https://hooks.localhost/x',
    ]) {
      const refused = await send(
        adminA,
        'POST',
        '/console/webhooks',
        webhookBody(client.id, { url }),
      );
      expect(refused.statusCode, url).toBe(400);
      expect(refused.json<{ errors: unknown }>().errors, url).toEqual([
        { field: 'url', message: words },
      ]);
    }
    expect(
      await rowsOf(tenantA, 'SELECT id FROM connect.webhook WHERE client_id = $1', [client.id]),
    ).toEqual([]);

    // A public literal and a name are taken; where a name leads is checked at each delivery.
    const literal = webhookBody(client.id, { url: 'https://93.184.216.34/hook' });
    const made = await newWebhook(adminA, client.id, literal);
    const moved = await send(adminA, 'PUT', `/console/webhooks/${made.id}`, {
      url: 'https://10.0.0.5/x',
      eventTypes: literal.eventTypes,
      paused: false,
    });
    expect(moved.statusCode).toBe(400);

    // One made before the check keeps its address and can still be paused.
    await rowsOf(tenantA, `UPDATE connect.webhook SET url = 'https://10.0.0.5/x' WHERE id = $1`, [
      made.id,
    ]);
    const paused = await send(adminA, 'PUT', `/console/webhooks/${made.id}`, {
      url: 'https://10.0.0.5/x',
      eventTypes: literal.eventTypes,
      paused: true,
    });
    expect(paused.statusCode).toBe(200);
  });

  it('are made without a secret, given one once, changed, paused and removed', async () => {
    const client = await newClient(adminA);
    const body = webhookBody(client.id);
    const made = await newWebhook(adminA, client.id, body);
    expect(made).toMatchObject({ status: 'needs_secret', secretRotatedAt: null });
    const same = await send(adminA, 'POST', '/console/webhooks', body);
    expect(same.statusCode).toBe(409);

    const refused = await send(adminA, 'POST', `/console/webhooks/${made.id}/secret`, undefined, {
      app: bare,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ detail: string }>().detail).toContain('not set up');

    const secret = await answer<{ secret: string; rotatedAt: string }>(
      send(adminA, 'POST', `/console/webhooks/${made.id}/secret`),
    );
    expect(secret.secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    const active = await answer<Webhook>(send(adminA, 'GET', `/console/webhooks/${made.id}`));
    expect(active).toMatchObject({ status: 'active', secretRotatedAt: secret.rotatedAt });
    const stored = await rowsOf<{ secret: Buffer }>(
      tenantA,
      'SELECT secret FROM connect.webhook WHERE id = $1',
      [made.id],
    );
    expect(stored[0]?.secret.toString('latin1')).not.toContain(secret.secret.slice(6, 20));

    const paused = await answer<Webhook>(
      send(adminA, 'PUT', `/console/webhooks/${made.id}`, {
        url: 'https://hooks.example.org/moved',
        eventTypes: ['grants.application_submitted.v1', 'grants.decision_released.v1'],
        paused: true,
      }),
    );
    expect(paused).toMatchObject({ status: 'paused' });
    const [change] = (await events(tenantA, 'connect.webhook.changed')).filter(
      (event) => event.entity_id === made.id,
    );
    expect(change?.changes).toEqual({
      'connect.webhook.url': {},
      'connect.webhook.event_types': {
        before: ['grants.decision_released.v1'],
        after: ['grants.application_submitted.v1', 'grants.decision_released.v1'],
      },
      'connect.webhook.paused': { before: false, after: true },
    });
    const trail = JSON.stringify([
      await events(tenantA, 'connect.webhook.created'),
      await events(tenantA, 'connect.webhook.changed'),
      await events(tenantA, 'connect.webhook.secret_rotated'),
    ]);
    expect(trail).not.toContain('hooks.example.org');
    expect(trail).not.toContain(secret.secret);

    expectLooksMissing(
      await send(adminB, 'GET', `/console/webhooks/${made.id}`),
      await send(adminB, 'GET', `/console/webhooks/${randomUUID()}`),
    );
    expect((await send(adminB, 'DELETE', `/console/webhooks/${made.id}`)).statusCode).toBe(404);
    expect((await send(adminA, 'DELETE', `/console/webhooks/${made.id}`)).statusCode).toBe(204);
    expect((await send(adminA, 'GET', `/console/webhooks/${made.id}`)).statusCode).toBe(404);
    const listed = await answer<{ webhooks: Webhook[] }>(send(adminA, 'GET', '/console/webhooks'));
    expect(listed.webhooks.map((webhook) => webhook.id)).not.toContain(made.id);
  });

  it('switch back on when an administrator unpauses one that was switched off', async () => {
    const client = await newClient(adminA);
    const body = webhookBody(client.id);
    const made = await newWebhook(adminA, client.id, body);
    await rowsOf(
      tenantA,
      'UPDATE connect.webhook SET failing_since = now(), disabled_at = now() WHERE id = $1',
      [made.id],
    );
    const off = await answer<Webhook>(send(adminA, 'GET', `/console/webhooks/${made.id}`));
    expect(off.status).toBe('disabled');
    const on = await answer<Webhook>(
      send(adminA, 'PUT', `/console/webhooks/${made.id}`, {
        url: body.url,
        eventTypes: body.eventTypes,
        paused: false,
      }),
    );
    expect(on.status).toBe('needs_secret');
    const stored = await rowsOf<{ failing_since: Date | null }>(
      tenantA,
      'SELECT failing_since FROM connect.webhook WHERE id = $1',
      [made.id],
    );
    expect(stored[0]?.failing_since).toBeNull();
  });
});

describe('the delivery log', () => {
  it('lists a page newest first, by state, and re-sends only while the event is kept', async () => {
    const client = await newClient(adminA);
    const made = await newWebhook(adminA, client.id);
    const add = (state: string, code: string | null) =>
      rowsOf<{ id: string }>(
        tenantA,
        `INSERT INTO connect.webhook_delivery (tenant_id, webhook_id, event_id, event_type, sequence, state, code)
         VALUES ($1, $2, gen_random_uuid(), 'grants.decision_released.v1', 1, $3, $4) RETURNING id`,
        [tenantA.id, made.id, state, code],
      );
    const [failed] = await add('failed', 'http_error');
    await rowsOf(
      tenantA,
      `INSERT INTO connect.webhook_attempt (tenant_id, delivery_id, number, http_status, duration_ms, code)
       VALUES ($1, $2, 1, 503, 42, 'http_error')`,
      [tenantA.id, failed?.id],
    );
    const [delivered] = await add('delivered', null);

    interface Page {
      deliveries: { id: string; state: string; attempts: { httpStatus: number | null }[] }[];
      nextCursor: string | null;
    }
    const url = `/console/webhooks/${made.id}/deliveries`;
    const page = await answer<Page>(send(adminA, 'GET', url));
    expect(page.deliveries.map((delivery) => delivery.id)).toEqual([delivered?.id, failed?.id]);
    expect(page.deliveries[1]?.attempts).toEqual([
      expect.objectContaining({ number: 1, httpStatus: 503, durationMs: 42, code: 'http_error' }),
    ]);
    expect(page.nextCursor).toBeNull();
    const only = await answer<Page>(send(adminA, 'GET', `${url}?state=failed`));
    expect(only.deliveries.map((delivery) => delivery.id)).toEqual([failed?.id]);
    const older = await answer<Page>(send(adminA, 'GET', `${url}?cursor=${delivered?.id ?? ''}`));
    expect(older.deliveries.map((delivery) => delivery.id)).toEqual([failed?.id]);
    expect((await send(adminA, 'GET', `${url}?cursor=${randomUUID()}`)).statusCode).toBe(400);
    expect((await send(adminB, 'GET', url)).statusCode).toBe(404);

    const resend = `${url}/${failed?.id ?? ''}/resend`;
    const noSecret = await send(adminA, 'POST', resend);
    expect(noSecret.statusCode).toBe(409);
    expect(noSecret.json<{ detail: string }>().detail).toContain('signing secret');
    await answer(send(adminA, 'POST', `/console/webhooks/${made.id}/secret`));
    // The event was never in the outbox, as one past its 90 days is not.
    const gone = await send(adminA, 'POST', resend);
    expect(gone.statusCode).toBe(409);
    expect(gone.json<{ detail: string }>().detail).toContain('can no longer be sent');
    expect((await send(adminB, 'POST', resend)).statusCode).toBe(404);
  });
});

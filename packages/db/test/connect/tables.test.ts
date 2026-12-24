// SPDX-License-Identifier: AGPL-3.0-or-later
//
// API clients, secrets, tokens, webhooks and the delivery log (migrations
// 0183 and 0184): the database sets every time and expiry, a revoked client
// stays revoked and nothing new is issued for it, a client has at most two
// secrets in use, app_api never reads a signing secret back, a new signing
// secret keeps the last for a day, and an event is delivered to a webhook
// once.

import { randomBytes } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addConnectParts,
  attemptRow,
  clientRow,
  deliveryRow,
  insertOutcome,
  secretRow,
  tokenRow,
  webhookRow,
  type ConnectParts,
} from './fixtures.ts';

let tenant: TestTenant;
let parts: ConnectParts;
beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addConnectParts(client, tenant));
}, 60_000);

const insert = (table: string, row: Readonly<Record<string, unknown>>) =>
  insertOutcome('app_api', tenant, `connect.${table}`, row);
const moreParts = () => asMigratorIn(tenant.id, (client) => addConnectParts(client, tenant));

describe('connect grants', () => {
  it('give app_auth, app_queue and PUBLIC nothing', async () => {
    const { rows } = await withClient('migrator', (client) =>
      client.query<{ role: string; table: string }>(
        `SELECT r.role, c.oid::regclass::text AS table
           FROM pg_catalog.pg_class c
          CROSS JOIN pg_catalog.unnest(ARRAY['app_auth', 'app_queue', 'public']) AS r(role)
          WHERE c.relnamespace = 'connect'::regnamespace AND c.relkind = 'r'
            AND (pg_catalog.has_any_column_privilege(r.role, c.oid, 'SELECT, INSERT, UPDATE')
                 OR pg_catalog.has_table_privilege(r.role, c.oid, 'DELETE'))`,
      ),
    );
    expect(rows).toEqual([]);
  });

  it('let app_api write a signing secret and never read one back', async () => {
    const sealed = randomBytes(60);
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          'UPDATE connect.webhook SET secret = $2, secret_key_version = 1 WHERE id = $1',
          [parts.webhook, sealed],
        ),
      ).toBe('ok');
      expect(
        await outcome(client, 'SELECT secret FROM connect.webhook WHERE id = $1', [parts.webhook]),
      ).toBe('42501');
      expect(
        await outcome(client, 'SELECT previous_secret FROM connect.webhook WHERE id = $1', [
          parts.webhook,
        ]),
      ).toBe('42501');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(
        await outcome(client, 'SELECT secret FROM connect.webhook WHERE id = $1', [parts.webhook]),
      ).toBe('ok');
      // The worker signs for a client and names it in an audit export, and reads nothing else about it.
      expect(
        await outcome(client, 'SELECT name FROM connect.api_client WHERE id = $1', [parts.client]),
      ).toBe('ok');
      expect(
        await outcome(client, 'SELECT created_by FROM connect.api_client WHERE id = $1', [
          parts.client,
        ]),
      ).toBe('42501');
      expect(await outcome(client, 'SELECT 1 FROM connect.api_client_secret')).toBe('42501');
    });
  });
});

describe('an API client', { timeout: 60_000 }, () => {
  it('holds only permissions a client may hold, and at least one', async () => {
    const row = (permissions: readonly string[]) =>
      clientRow(tenant, parts.member, { permissions });
    expect(await insert('api_client', row(['party.records.read', 'crm.records.read']))).toBe('ok');
    expect(await insert('api_client', row([]))).toBe('23514');
    expect(await insert('api_client', row(['grants.decisions.record']))).toBe('23514');
    expect(await insert('api_client', row(['connect.clients.manage']))).toBe('23514');
    expect(
      await insert('api_client', clientRow(tenant, parts.member, { ceiling: 'special' })),
    ).toBe('23514');
  });

  it('keeps its name to itself while it is in use, whatever the case', async () => {
    const name = `Synthetic Finance System ${String(Date.now())}`;
    await asMigratorIn(tenant.id, async (client) => {
      const first = await insertRow(
        client,
        'connect.api_client',
        clientRow(tenant, parts.member, { name }),
      );
      const again = clientRow(tenant, parts.member, { name: name.toUpperCase() });
      expect(
        await outcome(
          client,
          'INSERT INTO connect.api_client (tenant_id, name, permissions, created_by, updated_by) VALUES ($1, $2, $3, $4, $4)',
          [tenant.id, again.name, again.permissions, parts.member],
        ),
      ).toBe('23505');
      await client.query('UPDATE connect.api_client SET revoked_at = now() WHERE id = $1', [first]);
      await insertRow(client, 'connect.api_client', again);
    });
  });

  it('stays revoked, changes no more and is issued nothing new', async () => {
    const { client: id, member } = await moreParts();
    await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query(
        "UPDATE connect.api_client SET revoked_at = '2001-01-01', updated_by = $2 WHERE id = $1",
        [id, member],
      );
      const { rows } = await client.query<{ now: boolean }>(
        'SELECT revoked_at = now() AS now FROM connect.api_client WHERE id = $1',
        [id],
      );
      expect(rows[0]?.now).toBe(true);
      for (const change of [
        'revoked_at = NULL',
        "name = 'Synthetic again'",
        'last_used_at = now()',
      ]) {
        expect(
          await outcome(client, `UPDATE connect.api_client SET ${change} WHERE id = $1`, [id]),
          change,
        ).toBe('55000');
      }
      const add = async (table: string, row: Readonly<Record<string, unknown>>) => {
        const columns = Object.keys(row);
        return outcome(
          client,
          `INSERT INTO connect.${table} (${columns.join(', ')})
           VALUES (${columns.map((_, index) => `$${String(index + 1)}`).join(', ')})`,
          Object.values(row),
        );
      };
      expect(await add('api_client_secret', secretRow(tenant, id, member))).toBe('55000');
      expect(await add('api_token', tokenRow(tenant, id))).toBe('55000');
      expect(await add('webhook', webhookRow(tenant, id, member))).toBe('55000');
    });
  });

  it('has at most two secrets in use, each for 365 days by the database clock', async () => {
    const { client: id, member } = await moreParts();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = () =>
        outcome(
          client,
          'INSERT INTO connect.api_client_secret (tenant_id, client_id, secret_hash, created_by) VALUES ($1, $2, $3, $4)',
          [tenant.id, id, randomBytes(32), member],
        );
      // outcome() undoes each insert, so these two are added for good.
      for (let count = 0; count < 2; count++) {
        await client.query(
          'INSERT INTO connect.api_client_secret (tenant_id, client_id, secret_hash, created_by) VALUES ($1, $2, $3, $4)',
          [tenant.id, id, randomBytes(32), member],
        );
      }
      expect(await add()).toBe('23514');
      const { rows } = await client.query<{ id: string; year: boolean }>(
        `SELECT id, expires_at = now() + interval '365 days' AS year
           FROM connect.api_client_secret WHERE client_id = $1`,
        [id],
      );
      expect(rows.map((row) => row.year)).toEqual([true, true]);
      await client.query(
        "UPDATE connect.api_client_secret SET revoked_at = '2001-01-01' WHERE id = $1",
        [rows[0]?.id],
      );
      expect(await add()).toBe('ok');
      // Revoked once, a secret stays revoked.
      await client.query('UPDATE connect.api_client_secret SET revoked_at = NULL WHERE id = $1', [
        rows[0]?.id,
      ]);
      const after = await client.query<{ revoked: boolean }>(
        'SELECT revoked_at = now() AS revoked FROM connect.api_client_secret WHERE id = $1',
        [rows[0]?.id],
      );
      expect(after.rows[0]?.revoked).toBe(true);
      expect(
        await outcome(client, 'DELETE FROM connect.api_client_secret WHERE client_id = $1', [id]),
      ).toBe('42501');
    });
  });

  it('gets tokens that last 15 minutes, which only go once they have run out', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query(
        'INSERT INTO connect.api_token (tenant_id, client_id, token_hash) VALUES ($1, $2, $3)',
        [tenant.id, parts.client, randomBytes(32)],
      );
      const { rows } = await client.query<{ right: boolean }>(
        `SELECT expires_at = now() + interval '15 minutes' AS right
           FROM connect.api_token WHERE client_id = $1`,
        [parts.client],
      );
      expect(rows[0]?.right).toBe(true);
      const removed = await client.query('DELETE FROM connect.api_token WHERE client_id = $1', [
        parts.client,
      ]);
      expect(removed.rowCount).toBe(0);
    });
  });
});

describe('a webhook', { timeout: 60_000 }, () => {
  it('takes only an https address with no credentials, and well-formed event types', async () => {
    const row = (change: Readonly<Record<string, unknown>>) =>
      webhookRow(tenant, parts.client, parts.member, change);
    expect(await insert('webhook', row({}))).toBe('ok');
    for (const url of [
      'http://hooks.example.org/a',
      'https://user:secret@hooks.example.org/a',
      'https://hooks.example.org/a b',
      'https://hooks.example.org/a#part',
    ]) {
      expect(await insert('webhook', row({ url })), url).toBe('23514');
    }
    expect(await insert('webhook', row({ event_types: [] }))).toBe('23514');
    expect(await insert('webhook', row({ event_types: ['Grants.Decision'] }))).toBe('23514');
  });

  it('keeps its client, and keeps the last signing secret for a day after a new one', async () => {
    const made = await moreParts();
    const [first, second] = [randomBytes(60), randomBytes(60)];
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(client, 'UPDATE connect.webhook SET client_id = $2 WHERE id = $1', [
          made.webhook,
          parts.client,
        ]),
      ).toBe('42501');
      const set = (secret: Buffer, version: number) =>
        client.query(
          'UPDATE connect.webhook SET secret = $2, secret_key_version = $3 WHERE id = $1',
          [made.webhook, secret, version],
        );
      await set(first, 1);
      await set(second, 2);
    });
    // Nothing above was kept, so do it again where the worker can read it.
    await asMigratorIn(tenant.id, async (client) => {
      const set = (secret: Buffer, version: number) =>
        client.query(
          'UPDATE connect.webhook SET secret = $2, secret_key_version = $3 WHERE id = $1',
          [made.webhook, secret, version],
        );
      await set(first, 1);
      const before = await client.query<{ none: boolean }>(
        'SELECT previous_secret IS NULL AND previous_secret_until IS NULL AS none FROM connect.webhook WHERE id = $1',
        [made.webhook],
      );
      expect(before.rows[0]?.none).toBe(true);
      await set(second, 2);
      const { rows } = await client.query<{
        secret: Buffer;
        previous_secret: Buffer;
        previous_secret_key_version: number;
        day: boolean;
      }>(
        `SELECT secret, previous_secret, previous_secret_key_version,
                previous_secret_until = now() + interval '24 hours' AS day
           FROM connect.webhook WHERE id = $1`,
        [made.webhook],
      );
      expect(rows[0]?.secret.equals(second)).toBe(true);
      expect(rows[0]?.previous_secret.equals(first)).toBe(true);
      expect(rows[0]?.previous_secret_key_version).toBe(1);
      expect(rows[0]?.day).toBe(true);
      expect(
        await outcome(client, 'UPDATE connect.webhook SET secret = NULL WHERE id = $1', [
          made.webhook,
        ]),
      ).toBe('55000');
      await client.query("UPDATE connect.webhook SET removed_at = '2001-01-01' WHERE id = $1", [
        made.webhook,
      ]);
      expect(
        await outcome(client, 'UPDATE connect.webhook SET paused = true WHERE id = $1', [
          made.webhook,
        ]),
      ).toBe('55000');
    });
  });

  it('is sent an event once, and a re-send names the delivery it repeats', async () => {
    const made = await moreParts();
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const first = deliveryRow(tenant, made.webhook);
      const add = (row: Readonly<Record<string, unknown>>) => {
        const columns = Object.keys(row);
        return client.query<{ id: string }>(
          `INSERT INTO connect.webhook_delivery (${columns.join(', ')})
           VALUES (${columns.map((_, index) => `$${String(index + 1)}`).join(', ')})
           ON CONFLICT DO NOTHING RETURNING id`,
          Object.values(row),
        );
      };
      const id = (await add(first)).rows[0]?.id;
      expect((await add(first)).rowCount).toBe(0);
      const attempt = (number: number) =>
        outcome(
          client,
          'INSERT INTO connect.webhook_attempt (tenant_id, delivery_id, number, duration_ms, code) VALUES ($1, $2, $3, 10, $4)',
          [tenant.id, id, number, 'timeout'],
        );
      expect(await attempt(1)).toBe('ok');
      expect(await attempt(9)).toBe('23514');
      expect(
        await outcome(
          client,
          "UPDATE connect.webhook_delivery SET state = 'skipped' WHERE id = $1",
          [id],
        ),
      ).toBe('23514');
      // The log is not the worker's to trim before its 30 days are up.
      const removed = await client.query('DELETE FROM connect.webhook_delivery WHERE id = $1', [
        id,
      ]);
      expect(removed.rowCount).toBe(0);
    });
    await asMigratorIn(tenant.id, async (client) => {
      const id = await insertRow(
        client,
        'connect.webhook_delivery',
        deliveryRow(tenant, made.webhook),
      );
      await insertRow(client, 'connect.webhook_attempt', attemptRow(tenant, id));
    });
    expect(
      await insert('webhook_delivery', deliveryRow(tenant, made.webhook, { state: 'delivered' })),
    ).toBe('42501');
  });
});

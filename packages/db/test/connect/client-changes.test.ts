// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0453: what an API client changes (ADR 0066). A client that may
// change records names the member who approved it, at the database's own
// time; its idempotency keys are its own and cover a PUT and a PATCH; and
// its audit events name that member and no one from another tenant.

import { randomBytes, randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addConnectParts, clientRow, insertOutcome, type ConnectParts } from './fixtures.ts';

const CHANGES = ['crm.records.read', 'crm.records.manage'];

let tenant: TestTenant;
let other: TestTenant;
let parts: ConnectParts;
let theirs: ConnectParts;
beforeAll(async () => {
  tenant = await createTestTenant();
  other = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addConnectParts(client, tenant));
  theirs = await asMigratorIn(other.id, (client) => addConnectParts(client, other));
}, 60_000);

const insert = (table: string, row: Row) => insertOutcome('app_api', tenant, table, row);

describe('who approved what a client changes', { timeout: 30_000 }, () => {
  it('is named exactly when the client may change something, and is of its own tenant', async () => {
    const row = (change: Row) => clientRow(tenant, parts.member, change);
    const approved = { changes_approved_by: parts.member };
    expect(await insert('connect.api_client', row({ permissions: CHANGES, ...approved }))).toBe(
      'ok',
    );
    expect(await insert('connect.api_client', row({ permissions: CHANGES }))).toBe('23514');
    expect(await insert('connect.api_client', row(approved))).toBe('23514');
    expect(
      await insert(
        'connect.api_client',
        row({ permissions: CHANGES, changes_approved_by: theirs.member }),
      ),
    ).toBe('23503');
  });

  it("is dated by the database, which app_api can't do, and the date goes with the permission", async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { text, values } = insertStatement(
        client,
        'connect.api_client',
        clientRow(tenant, parts.member, {
          permissions: CHANGES,
          changes_approved_by: parts.member,
        }),
      );
      const made = await client.query<{ id: string }>(`${text} RETURNING id`, values);
      const id = made.rows[0]?.id;
      const read = async () => {
        const { rows } = await client.query<{ now: boolean | null }>(
          'SELECT changes_approved_at = now() AS now FROM connect.api_client WHERE id = $1',
          [id],
        );
        return rows[0]?.now;
      };
      expect(await read()).toBe(true);
      expect(
        await outcome(
          client,
          "UPDATE connect.api_client SET changes_approved_at = '2001-01-01' WHERE id = $1",
          [id],
        ),
      ).toBe('42501');
      await client.query(
        `UPDATE connect.api_client
            SET permissions = ARRAY['crm.records.read'], changes_approved_by = NULL
          WHERE id = $1`,
        [id],
      );
      expect(await read()).toBeNull();
    });
  });
});

describe("a client's idempotency key", { timeout: 30_000 }, () => {
  const keyRow = (change: Row): Row => ({
    tenant_id: tenant.id,
    route_id: 'PUT /console/people/:personId',
    key: randomUUID(),
    request_hash: randomBytes(32),
    ...change,
  });

  it("is its own or a member's, never both or neither", async () => {
    const [client, member] = [{ client_id: parts.client }, { membership_id: parts.member }];
    const post = { route_id: 'POST /console/crm/new-records' };
    expect(await insert('app.idempotency_key', keyRow(client))).toBe('ok');
    expect(await insert('app.idempotency_key', keyRow({ ...member, ...post }))).toBe('ok');
    expect(await insert('app.idempotency_key', keyRow({ ...client, ...member, ...post }))).toBe(
      '23514',
    );
    expect(await insert('app.idempotency_key', keyRow(post))).toBe('23514');
  });

  it("covers a change by PUT or PATCH, which a member's does not, and never a DELETE or the portal", async () => {
    const client = { client_id: parts.client };
    const route = (route_id: string, owner: Row = client) =>
      insert('app.idempotency_key', keyRow({ ...owner, route_id }));
    expect(await route('PATCH /console/crm/lists/:listId')).toBe('ok');
    expect(await route('DELETE /console/crm/lists/:listId')).toBe('23514');
    expect(await route('POST /portal/applications')).toBe('23514');
    expect(await route('PUT /console/people/:personId', { membership_id: parts.member })).toBe(
      '23514',
    );
  });

  it('is used once by one client, and another client may send the same one', async () => {
    const key = randomUUID();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = (client_id: string) => {
        const { text, values } = insertStatement(
          client,
          'app.idempotency_key',
          keyRow({ client_id, key }),
        );
        return client.query(text, values);
      };
      await add(parts.client);
      await add(randomUUID());
      await expect(add(parts.client)).rejects.toMatchObject({ code: '23505' });
    });
  });
});

describe("the member beside a client's audit event", { timeout: 30_000 }, () => {
  const event = (change: Row): Row => ({
    tenant_id: tenant.id,
    request_id: randomUUID(),
    actor_kind: 'system',
    action: 'crm.interaction.recorded',
    entity_type: 'crm.interaction',
    entity_id: randomUUID(),
    changes: {},
    ...change,
  });

  it('is written with the client only, and is of the same tenant', async () => {
    const approver = { origin_membership_id: parts.member };
    expect(await insert('app.audit_event', event({ client_id: parts.client, ...approver }))).toBe(
      'ok',
    );
    expect(await insert('app.audit_event', event(approver))).toBe('23514');
    expect(
      await insert(
        'app.audit_event',
        event({ client_id: parts.client, origin_membership_id: theirs.member }),
      ),
    ).toBe('23503');
  });
});

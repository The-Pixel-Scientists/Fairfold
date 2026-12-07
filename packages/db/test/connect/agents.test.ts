// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Agent access (migration 0194, ADR 0048): the database sets every time and
// expiry, a revoked connection stays revoked and nothing is issued for it,
// a code or a refresh token is used once, the call log is only added to,
// and an audit event names a connection only beside a member.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addAgentParts,
  agentClientRow,
  agentTokenRow,
  callRow,
  codeRow,
  connectionRow,
  insertOutcome,
  type AgentParts,
} from './fixtures.ts';

let tenant: TestTenant;
let parts: AgentParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addAgentParts(client, tenant));
}, 60_000);

const insert = (table: string, row: Readonly<Record<string, unknown>>) =>
  insertOutcome('app_api', tenant, `connect.${table}`, row);

const asApi = <T>(work: Parameters<typeof asRoleIn<T>>[2]) => asRoleIn('app_api', tenant.id, work);

const moreParts = () => asMigratorIn(tenant.id, (client) => addAgentParts(client, tenant));

describe('a connection', () => {
  it('runs out 90 days after the database made it, whatever the caller sends', async () => {
    const row = await asMigratorIn(tenant.id, async (client) => {
      const id = await insertRow(
        client,
        'connect.agent_connection',
        connectionRow(tenant, parts.agentClient, parts.member, {
          expires_at: new Date('2099-01-01T00:00:00Z'),
          revoked_at: new Date(),
          revoke_reason: 'by_member',
        }),
      );
      const { rows } = await client.query<{ days: number; revoked: boolean }>(
        `SELECT extract(day FROM expires_at - created_at)::int AS days,
                revoked_at IS NOT NULL AS revoked
           FROM connect.agent_connection WHERE id = $1`,
        [id],
      );
      return rows[0];
    });
    expect(row).toEqual({ days: 90, revoked: false });
  });

  it('is not made for a removed agent client', async () => {
    const removed = await asMigratorIn(tenant.id, async (client) => {
      const id = await insertRow(
        client,
        'connect.agent_client',
        agentClientRow(tenant, parts.member),
      );
      await client.query('UPDATE connect.agent_client SET removed_at = now() WHERE id = $1', [id]);
      return id;
    });
    expect(await insert('agent_connection', connectionRow(tenant, removed, parts.member))).toBe(
      '55000',
    );
  });

  it('stays revoked, and nothing is issued for it', async () => {
    const own = await moreParts();
    const outcomes = await asApi(async (client) => {
      await client.query(
        `UPDATE connect.agent_connection SET revoked_at = now(), revoke_reason = 'by_member'
          WHERE id = $1`,
        [own.connection],
      );
      return {
        again: await outcome(
          client,
          'UPDATE connect.agent_connection SET last_used_at = now() WHERE id = $1',
          [own.connection],
        ),
      };
    });
    expect(outcomes.again).toBe('55000');
    // The update above was undone with its transaction, so revoke it for good here.
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE connect.agent_connection SET revoked_at = now(), revoke_reason = 'by_member'
          WHERE id = $1`,
        [own.connection],
      ),
    );
    expect(await insert('agent_token', agentTokenRow(tenant, own.connection))).toBe('55000');
    expect(await insert('agent_code', codeRow(tenant, own.connection))).toBe('55000');
  });

  it('needs a reason with its revocation, and app_api cannot change what it grants', async () => {
    const outcomes = await asApi(async (client) => ({
      noReason: await outcome(
        client,
        'UPDATE connect.agent_connection SET revoked_at = now() WHERE id = $1',
        [parts.connection],
      ),
      widen: await outcome(
        client,
        `UPDATE connect.agent_connection SET ceiling = 'personal' WHERE id = $1`,
        [parts.connection],
      ),
      remove: await outcome(client, 'DELETE FROM connect.agent_connection WHERE id = $1', [
        parts.connection,
      ]),
    }));
    expect(outcomes).toEqual({ noReason: '23514', widen: '42501', remove: '42501' });
  });
});

describe('codes and tokens', () => {
  it('take their times from the database', async () => {
    const seconds = await asMigratorIn(tenant.id, async (client) => {
      const far = { expires_at: new Date('2099-01-01T00:00:00Z'), used_at: new Date() };
      const ids = [
        await insertRow(client, 'connect.agent_code', codeRow(tenant, parts.connection, far)),
        await insertRow(
          client,
          'connect.agent_token',
          agentTokenRow(tenant, parts.connection, far),
        ),
        await insertRow(
          client,
          'connect.agent_token',
          agentTokenRow(tenant, parts.connection, { ...far, kind: 'refresh' }),
        ),
      ];
      const { rows } = await client.query<{ seconds: number; used: boolean }>(
        `SELECT extract(epoch FROM expires_at - created_at)::int AS seconds, used_at IS NOT NULL AS used
           FROM (SELECT id, expires_at, created_at, used_at FROM connect.agent_code
                 UNION ALL
                 SELECT id, expires_at, created_at, used_at FROM connect.agent_token) t
          WHERE id = ANY($1::uuid[]) ORDER BY seconds`,
        [ids],
      );
      return rows;
    });
    expect(seconds).toEqual([
      { seconds: 60, used: false },
      { seconds: 900, used: false },
      { seconds: 30 * 86_400, used: false },
    ]);
  });

  it('are used once', async () => {
    const outcomes = await asApi(async (client) => {
      const refresh = await insertRow(
        client,
        'connect.agent_token',
        agentTokenRow(tenant, parts.connection, { kind: 'refresh' }),
      );
      const access = await insertRow(
        client,
        'connect.agent_token',
        agentTokenRow(tenant, parts.connection),
      );
      const use = 'UPDATE connect.agent_token SET used_at = now() WHERE id = $1';
      await client.query(use, [refresh]);
      return {
        second: await outcome(client, use, [refresh]),
        access: await outcome(client, use, [access]),
      };
    });
    expect(outcomes).toEqual({ second: '55000', access: '23514' });
  });

  it('are deleted by the worker alone, and only once they have run out', async () => {
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'connect.agent_token', agentTokenRow(tenant, parts.connection)),
    );
    const remove = 'DELETE FROM connect.agent_token WHERE id = $1';
    expect(await asApi((client) => outcome(client, remove, [id]))).toBe('42501');
    const deleted = await asRoleIn('app_worker', tenant.id, async (client) => {
      const { rowCount } = await client.query(remove, [id]);
      return rowCount;
    });
    expect(deleted).toBe(0);
  });
});

describe('the call log', () => {
  it('is added to and never changed', async () => {
    const outcomes = await asApi(async (client) => {
      const id = await insertRow(client, 'connect.agent_call', callRow(tenant, parts.connection));
      const { rowCount: updated } = await client
        .query('UPDATE connect.agent_call SET status = 500 WHERE id = $1', [id])
        .catch(() => ({ rowCount: -1 }));
      return { updated };
    });
    expect(outcomes.updated).toBe(-1);
    expect(
      await asApi((client) =>
        outcome(client, 'DELETE FROM connect.agent_call WHERE connection_id = $1', [
          parts.connection,
        ]),
      ),
    ).toBe('42501');
  });
});

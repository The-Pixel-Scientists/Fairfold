// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0186: the API client an audit event was written for (ADR 0044,
// ADR 0055). Only app_api names one, only on a system event that names no
// job, and the event stays invisible to every other tenant.

import { randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import { beforeAll, describe, expect, it } from 'vitest';

import { insertAuditEvent } from '../../src/audit.ts';
import { createDatabase } from '../../src/database.ts';
import { trustedTenantId, withTenant } from '../../src/tenant-context.ts';
import { databaseSettings } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

let tenant: TestTenant;
beforeAll(async () => {
  tenant = await createTestTenant();
}, 30_000);

function clientEvent(owner: TestTenant, change: Row = {}): Row {
  return {
    tenant_id: owner.id,
    request_id: randomUUID(),
    actor_kind: 'system',
    action: 'grants.application.viewed',
    entity_type: 'grants.application',
    entity_id: randomUUID(),
    changes: {},
    client_id: randomUUID(),
    ...change,
  };
}

const insertAs = (role: 'app_api' | 'app_worker', row: Row) =>
  asRoleIn(role, tenant.id, (client) => {
    const { text, values } = insertStatement(client, 'app.audit_event', row);
    return outcome(client, text, values);
  });

describe('app.audit_event client_id', { timeout: 60_000 }, () => {
  it("keeps each tenant's client events from every other tenant", async () => {
    await expectCrossTenantDenial('app.audit_event', (_client, owner) =>
      Promise.resolve(clientEvent(owner)),
    );
  });

  it('is written by insertAuditEvent as app_api, on a system event', async () => {
    const db: Kysely<unknown> = createDatabase(databaseSettings('app_api', 1));
    const clientId = randomUUID();
    const requestId = randomUUID();
    try {
      await withTenant(db, trustedTenantId(tenant.id), (trx) =>
        insertAuditEvent(trx, {
          requestId,
          actorKind: 'system',
          actorId: null,
          action: 'grants.application.viewed',
          entityType: 'grants.application',
          entityId: randomUUID(),
          changes: {},
          client: { clientId, approvedBy: null },
        }),
      );
      await expect(
        withTenant(db, trustedTenantId(tenant.id), (trx) =>
          insertAuditEvent(trx, {
            requestId: randomUUID(),
            actorKind: 'operator',
            actorId: null,
            action: 'grants.application.viewed',
            entityType: 'grants.application',
            entityId: randomUUID(),
            changes: {},
            client: { clientId, approvedBy: null },
          }),
        ),
      ).rejects.toThrow('Only a system event that names no job names an API client.');
    } finally {
      await db.destroy();
    }
    const rows = await asMigratorIn(tenant.id, async (client) => {
      const found = await client.query<{ actor_kind: string; actor_id: string | null }>(
        'SELECT actor_kind, actor_id FROM app.audit_event WHERE request_id = $1 AND client_id = $2',
        [requestId, clientId],
      );
      return found.rows;
    });
    expect(rows).toEqual([{ actor_kind: 'system', actor_id: null }]);
  });

  it('is refused on anything but a system event with no job, and from the worker', async () => {
    expect(await insertAs('app_api', clientEvent(tenant))).toBe('ok');
    expect(await insertAs('app_api', clientEvent(tenant, { actor_kind: 'operator' }))).toBe(
      '23514',
    );
    expect(await insertAs('app_worker', clientEvent(tenant))).toBe('42501');
    // A job's event never names a client: the migrator may write every column, and the check still refuses.
    const both = await asMigratorIn(tenant.id, (client) => {
      const { text, values } = insertStatement(
        client,
        'app.audit_event',
        clientEvent(tenant, { job_id: randomUUID() }),
      );
      return outcome(client, text, values);
    });
    expect(both).toBe('23514');
  });
});

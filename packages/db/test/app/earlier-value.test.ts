// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.earlier_value (migration 0599, ADR 0141): what personal or free text
// said before a change, denied across tenants, changed by no app role, and
// gone with its event and with its record.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { insertAuditEvent } from '../../src/audit.ts';
import { createDatabase } from '../../src/database.ts';
import { trustedTenantId, withTenant } from '../../src/tenant-context.ts';
import { databaseSettings } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { expectEveryRoleRefused } from '../notes/fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import { asMigratorIn, createTestTenant, insertRow, type TestTenant } from '../tenants.ts';

import type pg from 'pg';

const RECORD = '01900000-0000-7000-8000-000000000001';

async function valueRow(client: pg.ClientBase, tenant: TestTenant) {
  const eventId = await insertRow(client, 'app.audit_event', {
    tenant_id: tenant.id,
    request_id: RECORD,
    actor_kind: 'system',
    action: 'governance.risk.updated',
    entity_type: 'governance.risk',
    entity_id: RECORD,
    changes: {},
  });
  return {
    tenant_id: tenant.id,
    audit_event_id: eventId,
    entity_id: RECORD,
    field_id: 'governance.risk.title',
    value: 'Fire at the hall',
  };
}

let tenant: TestTenant;
const db = createDatabase<unknown>(databaseSettings('app_api', 2));

beforeAll(async () => {
  tenant = await createTestTenant();
}, 60_000);

afterAll(() => db.destroy());

describe('app.earlier_value', { timeout: 30_000 }, () => {
  it('is denied across tenants', () => expectCrossTenantDenial('app.earlier_value', valueRow));

  it('is changed by no app role', async () => {
    const id = await asMigratorIn(tenant.id, async (client) =>
      insertRow(client, 'app.earlier_value', await valueRow(client, tenant)),
    );
    await expectEveryRoleRefused(
      tenant,
      "UPDATE app.earlier_value SET value = 'Flood' WHERE id = $1",
      [id],
    );
  });

  it('keeps nothing about somebody erased, though the event still says what changed', async () => {
    const subject = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const entityId = '01900000-0000-7000-8000-000000000002';
    const change = () =>
      withTenant(db, trustedTenantId(tenant.id), (tx) =>
        insertAuditEvent(tx, {
          requestId: RECORD,
          actorKind: 'system',
          actorId: null,
          action: 'governance.risk.updated',
          entityType: 'governance.risk',
          entityId,
          subjectPartyId: subject,
          changes: {},
          earlier: { 'governance.risk.title': 'Fire at the hall' },
        }),
      );
    const kept = () =>
      asMigratorIn(tenant.id, async (client) => {
        const { rows } = await client.query<{ events: number; words: number }>(
          `SELECT (SELECT count(*)::int FROM app.audit_event WHERE entity_id = $1) AS events,
                  (SELECT count(*)::int FROM app.earlier_value WHERE entity_id = $1) AS words`,
          [entityId],
        );
        return rows[0];
      });
    await change();
    expect(await kept()).toEqual({ events: 1, words: 1 });
    await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        'UPDATE party.person SET given_name = NULL, family_name = NULL, phone = NULL, email = $2 WHERE id = $1',
        [subject, `${subject}@erased.invalid`],
      );
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [subject]);
    });
    await change();
    expect(await kept()).toEqual({ events: 2, words: 1 });
    await expect(
      asMigratorIn(tenant.id, async (client) =>
        insertRow(client, 'app.earlier_value', {
          ...(await valueRow(client, tenant)),
          subject_party_id: subject,
        }),
      ),
    ).rejects.toThrow(/erased/);
  });

  it('goes with a record whose table forgets it', async () => {
    const left = await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        'CREATE TEMPORARY TABLE forgotten (tenant_id uuid, id uuid) ON COMMIT DROP',
      );
      await client.query(
        `CREATE TRIGGER forget_earlier_values AFTER DELETE ON forgotten
           FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values()`,
      );
      await client.query('INSERT INTO forgotten VALUES ($1, $2)', [tenant.id, RECORD]);
      await insertRow(client, 'app.earlier_value', await valueRow(client, tenant));
      await client.query('DELETE FROM forgotten');
      const { rowCount } = await client.query(
        'SELECT 1 FROM app.earlier_value WHERE entity_id = $1',
        [RECORD],
      );
      return rowCount;
    });
    expect(left).toBe(0);
  });
});

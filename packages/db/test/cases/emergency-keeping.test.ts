// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long emergency access to a case is kept (migration 0468, ADR 0037):
// app.purge_expired_audit() deletes a grant on the day the database gave it,
// with its review, who was told and the line on the case, and says how many.
// A grant whose day has not come stays whole, and so does everybody else on
// the case, and another tenant's.

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { breakGlassRow } from '../teams/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';
import { addCaseParts, childRow } from './fixtures.ts';

/** The tables a grant is written across. */
const TABLES = [
  'app.break_glass',
  'app.break_glass_review',
  'app.access_alert',
  'cases.case_access',
] as const;

/** A grant opened so long ago, reviewed, with somebody told, on a case of its own. */
async function addGrant(client: pg.ClientBase, tenant: TestTenant, age: string): Promise<void> {
  const parts = await addCaseParts(client, tenant);
  const lead = await addMember(client, tenant, ['safeguarding_lead']);
  await insertRow(client, 'cases.case_access', childRow.access(tenant, parts));
  await client.query('ALTER TABLE app.break_glass DISABLE TRIGGER set_break_glass_times');
  const { rows } = await client.query<{ granted: Date; expires: Date; until: Date }>(
    `SELECT at AS granted, at + interval '1 hour' AS expires,
            ((at AT TIME ZONE 'UTC') + interval '12 months') AT TIME ZONE 'UTC' AS until
       FROM (SELECT now() - $1::interval AS at) AS o`,
    [age],
  );
  const grant = await insertRow(
    client,
    'app.break_glass',
    breakGlassRow(tenant, lead, {
      record_id: parts.caseId,
      granted_at: rows[0]?.granted,
      expires_at: rows[0]?.expires,
      retain_until: rows[0]?.until,
    }),
  );
  await client.query('ALTER TABLE app.break_glass ENABLE TRIGGER set_break_glass_times');
  await insertRow(
    client,
    'cases.case_access',
    childRow.access(tenant, parts, {
      kind: 'break_glass',
      membership_id: lead,
      break_glass_id: grant,
    }),
  );
  await insertRow(client, 'app.break_glass_review', {
    tenant_id: tenant.id,
    break_glass_id: grant,
    reviewer_membership_id: parts.member,
    outcome: 'justified',
  });
  for (const about of [
    { break_glass_id: grant },
    { record_type: 'cases.case', record_id: parts.caseId, kind: 'nobody_reaches' },
  ]) {
    await insertRow(client, 'app.access_alert', {
      tenant_id: tenant.id,
      kind: 'opened',
      recipient_membership_id: parts.member,
      ...about,
    });
  }
}

const counts = (tenant: TestTenant) =>
  asMigratorIn(tenant.id, async (client) => {
    const found: number[] = [];
    for (const table of TABLES) {
      const { rows } = await client.query<{ count: string }>(
        `SELECT count(*) AS count FROM ${table}`,
      );
      found.push(Number(rows[0]?.count));
    }
    return found;
  });

function purge(tenant: TestTenant) {
  return withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows } = await client.query<{ deleted: number }>(
      'SELECT app.purge_expired_audit() AS deleted',
    );
    await client.query('COMMIT');
    return rows[0]?.deleted;
  });
}

describe('emergency access whose time is up', { timeout: 60_000 }, () => {
  it('goes with all that hangs from it, and leaves the rest', async () => {
    const [tenant, elsewhere] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      await addGrant(client, tenant, '13 months');
      await addGrant(client, tenant, '11 months');
    });
    await asMigratorIn(elsewhere.id, (client) => addGrant(client, elsewhere, '13 months'));
    expect(await counts(tenant)).toEqual([2, 2, 4, 4]);

    // The count is of audit events alone, which a caller compares with the cap.
    expect(await purge(tenant)).toBe(0);
    expect(await counts(tenant)).toEqual([1, 1, 3, 3]);
    expect(await purge(tenant)).toBe(0);
    expect(await counts(tenant)).toEqual([1, 1, 3, 3]);
    expect(await counts(elsewhere)).toEqual([1, 1, 2, 2]);

    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<{ changes: unknown }>(
        "SELECT changes FROM app.audit_event WHERE action = 'platform.retention.applied'",
      ),
    );
    expect(rows.map(({ changes }) => changes)).toEqual([
      { policy: 'audit', target: 'app.break_glass', deleted: 1 },
    ]);
  });
});

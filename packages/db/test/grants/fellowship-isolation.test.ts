// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0403: fellowships. Each tenant sees and changes only its own,
// a review that was held never changes, a change to the dates is never
// taken away, and the database refuses a change whose dates contradict it.

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { withClient } from '../connect.ts';
import { addPerson } from '../party/fixtures.ts';
import { addTestTenant, insertRow, outcome, type TestTenant } from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';

async function addFellowship(client: pg.ClientBase, owner: TestTenant) {
  const { id, parts } = await addApplication(client, owner);
  const row = {
    tenant_id: owner.id,
    application_id: id,
    starts_on: '2027-01-01',
    first_ends_on: '2029-01-01',
    ends_on: '2029-01-01',
    cohort: '2027',
    created_by: parts.member,
    updated_by: parts.member,
  };
  return { row, member: parts.member, id: await insertRow(client, 'grants.fellowship', row) };
}

describe('the fellowship tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's fellowships from every other tenant", async () => {
    await expectCrossTenantDenial('grants.fellowship', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        starts_on: '2027-01-01',
        first_ends_on: '2029-01-01',
        ends_on: '2029-01-01',
        cohort: '2027',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it('keeps who supports a fellow from every other tenant', async () => {
    await expectCrossTenantDenial('grants.fellowship_person', async (client, owner) => {
      const { id, member } = await addFellowship(client, owner);
      return {
        tenant_id: owner.id,
        fellowship_id: id,
        person_id: await addPerson(client, owner),
        role: 'mentor',
        starts_on: '2027-01-01',
        created_by: member,
        updated_by: member,
      };
    });
  });

  it('keeps progress reviews from every other tenant', async () => {
    await expectCrossTenantDenial('grants.fellowship_review', async (client, owner) => {
      const { id, member } = await addFellowship(client, owner);
      return {
        tenant_id: owner.id,
        fellowship_id: id,
        title: 'First review',
        due_on: '2027-06-01',
        created_by: member,
      };
    });
  });

  it('keeps changes to the dates from every other tenant', async () => {
    await expectCrossTenantDenial('grants.fellowship_change', async (client, owner) => {
      const { id, member } = await addFellowship(client, owner);
      return {
        tenant_id: owner.id,
        fellowship_id: id,
        position: 1,
        kind: 'extension',
        reason: 'more_time',
        effective_on: '2028-01-01',
        ends_on_before: '2029-01-01',
        ends_on_after: '2029-06-01',
        created_by: member,
      };
    });
  });

  it('keeps a held review for good, and refuses a change its own dates contradict', async () => {
    await withClient('migrator', async (client) => {
      const owner = await addTestTenant(client);
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [owner.id]);
      const { id, member } = await addFellowship(client, owner);
      const review = await insertRow(client, 'grants.fellowship_review', {
        tenant_id: owner.id,
        fellowship_id: id,
        title: 'First review',
        due_on: '2027-06-01',
        held_on: '2027-06-02',
        outcome: 'on_track',
        note: 'All well.',
        recorded_by: member,
        recorded_at: '2027-06-02T10:00:00Z',
        created_by: member,
      });
      const refused = '55000';
      expect(
        await outcome(client, "UPDATE grants.fellowship_review SET note = '' WHERE id = $1", [
          review,
        ]),
      ).toBe(refused);
      expect(
        await outcome(client, 'DELETE FROM grants.fellowship_review WHERE id = $1', [review]),
      ).toBe(refused);

      const change = (kind: string, after: string, back: string | null = null) =>
        outcome(
          client,
          `INSERT INTO grants.fellowship_change (tenant_id, fellowship_id, position, kind, reason,
             effective_on, expected_back_on, ends_on_before, ends_on_after, created_by)
           VALUES ($1, $2, 1, $3, 'other', '2028-01-01', $4, '2029-01-01', $5, $6)`,
          [owner.id, id, kind, back, after, member],
        );
      const contradicts = '23514';
      expect(await change('extension', '2029-01-01')).toBe(contradicts);
      expect(await change('early_end', '2029-01-01')).toBe(contradicts);
      expect(await change('pause', '2029-06-01')).toBe(contradicts);
      expect(await change('extension', '2029-06-01', '2028-06-01')).toBe(contradicts);
      expect(await change('pause', '2029-01-01', '2028-01-01')).toBe(contradicts);
      expect(await change('pause', '2029-01-01', '2028-06-01')).toBe('ok');
      await client.query('ROLLBACK');
    });
  });
});

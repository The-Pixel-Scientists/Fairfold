// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0490: a grant's dates, what was first agreed on it, and each time
// a report's due date moved. Each tenant sees and changes only its own rows.
// What was first agreed never changes, except for dates a member enters
// afterwards. A variation of the dates leaves the award and payments alone.

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';
import { aVariationRequest } from './variation-fixtures.ts';

async function addReport(client: pg.ClientBase, tenant: TestTenant) {
  const { id, parts } = await addApplication(client, tenant);
  const report = await insertRow(client, 'grants.progress_report', {
    tenant_id: tenant.id,
    application_id: id,
    title: 'Final report',
    due_on: '2027-12-31',
    created_by: parts.member,
  });
  return { report, member: parts.member };
}

describe('what was first agreed on a grant', { timeout: 60_000 }, () => {
  it("keeps each tenant's grant dates from every other tenant", async () => {
    await expectCrossTenantDenial('grants.grant_dates', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        starts_on: '2027-01-01',
        ends_on: '2027-12-31',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it("keeps each tenant's first terms from every other tenant", async () => {
    await expectCrossTenantDenial('grants.original_terms', async (client, owner) => {
      const { id } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        because: 'agreement',
        fixed_at: '2027-01-01T09:00:00Z',
      };
    });
  });

  it("keeps each tenant's moved reports from every other tenant", async () => {
    await expectCrossTenantDenial('grants.report_date_change', async (client, owner) => {
      const { report, member } = await addReport(client, owner);
      return {
        tenant_id: owner.id,
        report_id: report,
        due_before: '2027-12-31',
        due_after: '2028-01-31',
        reason: 'The evaluation runs late.',
        created_by: member,
      };
    });
  });

  it('never changes what was kept, and takes dates nobody had recorded', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const keep = async (dates: Record<string, unknown>) => {
        const { id, parts } = await addApplication(client, tenant);
        const terms = await insertRow(client, 'grants.original_terms', {
          tenant_id: tenant.id,
          application_id: id,
          because: 'agreement',
          fixed_at: '2027-01-01T09:00:00Z',
          payments: JSON.stringify([]),
          ...dates,
        });
        const change = (set: string, ...values: unknown[]) =>
          outcome(client, `UPDATE grants.original_terms SET ${set} WHERE id = $1`, [
            terms,
            ...values,
          ]);
        const apply = (set: string, ...values: unknown[]) =>
          client.query(`UPDATE grants.original_terms SET ${set} WHERE id = $1`, [terms, ...values]);
        return { change, apply, member: parts.member };
      };

      const known = await keep({ starts_on: '2027-01-01', ends_on: '2027-12-31' });
      expect(await known.change(`ends_on = '2028-12-31'`)).toBe('23514');
      expect(
        await known.change(`ends_on = '2028-12-31', dates_entered_by = $2`, known.member),
      ).toBe('23514');

      const unknown = await keep({});
      expect(await unknown.change(`ends_on = '2027-12-31'`)).toBe('23514');
      await unknown.apply(`ends_on = '2027-12-31', dates_entered_by = $2`, unknown.member);
      // Entered by hand, so it can be put right by hand.
      expect(await unknown.change(`ends_on = '2027-11-30'`)).toBe('ok');
      expect(await unknown.change(`starts_on = '2028-01-01'`)).toBe('23514');
      for (const set of [
        'payments = NULL',
        `because = 'payment'`,
        'fixed_at = now()',
        `budget = '[]'`,
        'dates_entered_by = NULL',
      ]) {
        expect(await unknown.change(set), set).toBe('23514');
      }
    });
  });

  it('keeps an end after its start, and a move that moves', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const dates = (change: Record<string, unknown>) => {
        const statement = insertStatement(client, 'grants.grant_dates', {
          tenant_id: tenant.id,
          application_id: id,
          created_by: parts.member,
          updated_by: parts.member,
          ...change,
        });
        return outcome(client, statement.text, statement.values);
      };
      expect(await dates({ starts_on: '2027-02-01', ends_on: '2027-01-31' })).toBe('23514');
      expect(await dates({ started_on: '2027-02-01', ended_on: '2027-01-31' })).toBe('23514');
      expect(await dates({ ends_on: '2027-01-31' })).toBe('ok');

      const { report, member } = await addReport(client, tenant);
      const moved = insertStatement(client, 'grants.report_date_change', {
        tenant_id: tenant.id,
        report_id: report,
        due_before: '2027-12-31',
        due_after: '2027-12-31',
        reason: 'No move at all.',
        created_by: member,
      });
      expect(await outcome(client, moved.text, moved.values)).toBe('23514');
    });
  });
});

describe('a variation of the dates', { timeout: 60_000 }, () => {
  it('leaves the award and payments alone, and waits beside one of the money', async () => {
    const tenant = await createTestTenant();
    const requests = [
      await aVariationRequest(tenant),
      await aVariationRequest(tenant),
      await aVariationRequest(tenant),
    ];
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const row = (change: Record<string, unknown>) => ({
        tenant_id: tenant.id,
        application_id: id,
        reason: 'The grantee asked.',
        kind: 'dates',
        ends_after: '2028-06-30',
        award_before_minor: 1_000_000,
        award_after_minor: 1_000_000,
        payments: JSON.stringify([]),
        approval_request_id: requests[0],
        created_by: parts.member,
        ...change,
      });
      const attempt = (change: Record<string, unknown>) => {
        const statement = insertStatement(client, 'grants.variation', row(change));
        return outcome(client, statement.text, statement.values);
      };
      expect(await attempt({ ends_after: null })).toBe('23514');
      expect(await attempt({ starts_after: '2028-07-01' })).toBe('23514');
      expect(await attempt({ award_after_minor: 900_000 })).toBe('23514');
      expect(await attempt({ payments: JSON.stringify([{}]) })).toBe('23514');
      expect(await attempt({ kind: 'change' })).toBe('23514');

      const dates = await insertRow(client, 'grants.variation', row({}));
      const money = await insertRow(
        client,
        'grants.variation',
        row({
          kind: 'change',
          ends_after: null,
          award_after_minor: 1_200_000,
          approval_request_id: requests[1],
        }),
      );
      expect(await attempt({ approval_request_id: requests[2] })).toBe('23505');

      const change = (variation: string, set: string) =>
        outcome(client, `UPDATE grants.variation SET ${set} WHERE id = $1`, [variation]);
      expect(await change(dates, `ends_after = '2029-06-30'`)).toBe('23514');
      const restated = 'award_before_minor = 1200000, award_after_minor = 1200000';
      expect(await change(dates, restated)).toBe('23514');
      expect(await change(money, `${restated}, status = 'applied'`)).toBe('23514');
    });
  });
});

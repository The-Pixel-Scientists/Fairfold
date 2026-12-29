// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0544: red, amber and green ratings. Each tenant sees and changes
// only its own, a grant has one rating set by hand at a time, and one that
// has been set can be ended and nothing else.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
} from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';

const RED = { rating: 'red', explanation: 'Synthetic reason.', until_on: '2027-01-31' };

describe('the rating tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's ratings and rules from every other tenant", async () => {
    await expectCrossTenantDenial('grants.rating_by_hand', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return { tenant_id: owner.id, application_id: id, created_by: parts.member, ...RED };
    });
    await expectCrossTenantDenial('grants.rating_setting', async (client, owner) => ({
      tenant_id: owner.id,
      checks: '{}',
      measures: '{}',
      updated_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it('holds one rating by hand for a grant, which can only be ended', async () => {
    const tenant = await createTestTenant();
    const { id, parts } = await asMigratorIn(tenant.id, (client) => addApplication(client, tenant));
    const row = (change: Row = {}): Row => ({
      tenant_id: tenant.id,
      application_id: id,
      created_by: parts.member,
      ...RED,
      ...change,
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = (change: Row = {}) => {
        const { text, values } = insertStatement(client, 'grants.rating_by_hand', row(change));
        return outcome(client, text, values);
      };
      expect(await add({ explanation: '' })).toBe('23514');
      expect(await add({ rating: 'blue' })).toBe('23514');
      const first = await insertRow(client, 'grants.rating_by_hand', row());
      expect(await add()).toBe('23505');
      const change = (set: string) =>
        outcome(client, `UPDATE grants.rating_by_hand SET ${set} WHERE id = $1`, [first]);
      expect(await change("rating = 'green'")).toBe('42501');
      expect(await change("explanation = 'Another.'")).toBe('42501');
      expect(await change('ended_at = now()')).toBe('23514');
      const ended =
        'UPDATE grants.rating_by_hand SET ended_at = now(), ended_by = $2 WHERE id = $1';
      await client.query(ended, [first, parts.member]);
      // Ended is ended: it is not opened again, and not moved to another day.
      expect(await change('ended_at = NULL, ended_by = NULL')).toBe('55000');
      expect(await change("ended_at = '2020-01-01'")).toBe('55000');
      expect(await add()).toBe('ok');
      expect(
        await outcome(client, 'DELETE FROM grants.rating_by_hand WHERE id = $1', [first]),
      ).toBe('42501');
    });
  });
});

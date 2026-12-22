// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registers' own rules (migration 0410): a rating, a reading and a
// confirmation never change; a policy has one draft at a time and an
// approved version never changes or goes; a tenant has one row of settings;
// and access to the trustees' pages keeps an address only while the
// invitation waits, belongs to one account and never comes back once ended.

import { beforeAll, describe, expect, it } from 'vitest';

import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  accessRow,
  addGovernanceParts,
  confirmationRow,
  incidentRow,
  insertOutcome,
  policyRow,
  ratingRow,
  riskRow,
  settingRow,
  versionRow,
} from './fixtures.ts';

let tenant: TestTenant;
let member: string;
let person: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    ({ member } = await addGovernanceParts(client, tenant));
    person = await addPerson(client, tenant);
  });
}, 60_000);

const inTenant = <T>(work: Parameters<typeof asRoleIn<T>>[2]) =>
  asRoleIn('app_api', tenant.id, work);

describe('governance.register_setting', { timeout: 30_000 }, () => {
  it('is one row for a tenant, with high above medium', async () => {
    await inTenant(async (client) => {
      await insertRow(client, 'governance.register_setting', settingRow(tenant, member));
      const again = insertStatement(
        client,
        'governance.register_setting',
        settingRow(tenant, member),
      );
      expect(await outcome(client, again.text, again.values)).toBe('23505');
    });
    const insert = (change: Record<string, unknown>) =>
      insertOutcome(
        'app_api',
        tenant,
        'governance.register_setting',
        settingRow(tenant, member, change),
      );
    expect(await insert({ medium_from: 15, high_from: 15 })).toBe('23514');
    expect(await insert({ likelihood_words: ['1', '2'] })).toBe('23514');
    expect(await insert({ review_conflict_rule: 'ignore' })).toBe('23514');
  });
});

describe('governance.risk and its ratings', { timeout: 30_000 }, () => {
  it('scores from 1 to 5, and says why only once closed', async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'governance.risk', riskRow(tenant, member, change));
    expect(await insert({})).toBe('ok');
    expect(await insert({ likelihood: 6 })).toBe('23514');
    expect(await insert({ target_likelihood: 2 })).toBe('23514');
  });

  it('keeps every rating as it was made, and never deletes a risk', async () => {
    await inTenant(async (client) => {
      const risk = await insertRow(client, 'governance.risk', riskRow(tenant, member));
      const rating = await insertRow(
        client,
        'governance.risk_rating',
        ratingRow(tenant, member, risk),
      );
      expect(
        await outcome(client, 'UPDATE governance.risk_rating SET impact = 1 WHERE id = $1', [
          rating,
        ]),
      ).toBe('42501');
      expect(
        await outcome(client, 'DELETE FROM governance.risk_rating WHERE id = $1', [rating]),
      ).toBe('42501');
      expect(await outcome(client, 'DELETE FROM governance.risk WHERE id = $1', [risk])).toBe(
        '42501',
      );
    });
  });
});

describe('governance.policy_version', { timeout: 30_000 }, () => {
  it('is one draft at a time, and never changes or goes once approved', async () => {
    await inTenant(async (client) => {
      const policy = await insertRow(client, 'governance.policy', policyRow(tenant, member));
      const version = await insertRow(
        client,
        'governance.policy_version',
        versionRow(tenant, member, policy),
      );
      const second = insertStatement(
        client,
        'governance.policy_version',
        versionRow(tenant, member, policy, { number: 2 }),
      );
      expect(await outcome(client, second.text, second.values)).toBe('23505');
      const { rows } = await client.query<{ now: boolean }>(
        `UPDATE governance.policy_version
            SET approved_at = '2000-01-01', approved_by = $2, approved_on = '2026-12-01',
                effective_on = '2026-12-01'
          WHERE id = $1 RETURNING approved_at > '2026-01-01' AS now`,
        [version, member],
      );
      expect(rows[0]?.now).toBe(true);
      expect(
        await outcome(client, "UPDATE governance.policy_version SET body = 'Other' WHERE id = $1", [
          version,
        ]),
      ).toBe('55000');
      expect(
        await outcome(client, 'DELETE FROM governance.policy_version WHERE id = $1', [version]),
      ).toBe('55000');
      expect(await outcome(client, second.text, second.values)).toBe('ok');
    });
  });

  it('is not approved empty', async () => {
    await inTenant(async (client) => {
      const policy = await insertRow(client, 'governance.policy', policyRow(tenant, member));
      const version = await insertRow(
        client,
        'governance.policy_version',
        versionRow(tenant, member, policy, { body: '' }),
      );
      expect(
        await outcome(
          client,
          `UPDATE governance.policy_version
              SET approved_at = now(), approved_by = $2, approved_on = '2026-12-01',
                  effective_on = '2026-12-01'
            WHERE id = $1`,
          [version, member],
        ),
      ).toBe('23514');
    });
  });
});

describe('governance.incident', { timeout: 30_000 }, () => {
  it('is reported on or after the day it happened', async () => {
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'governance.incident',
        incidentRow(tenant, member, { happened_on: '2026-12-02' }),
      ),
    ).toBe('23514');
  });
});

describe('governance.interest_confirmation', { timeout: 30_000 }, () => {
  it('moves in a merge and otherwise stays as it was made', async () => {
    await inTenant(async (client) => {
      const id = await insertRow(
        client,
        'governance.interest_confirmation',
        confirmationRow(tenant, member, person),
      );
      const change = (column: string) =>
        outcome(
          client,
          `UPDATE governance.interest_confirmation SET ${column} = ${column} WHERE id = $1`,
          [id],
        );
      expect(await change('person_id')).toBe('ok');
      expect(await change('confirmed_on')).toBe('42501');
      expect(
        await outcome(client, 'DELETE FROM governance.interest_confirmation WHERE id = $1', [id]),
      ).toBe('42501');
    });
  });
});

describe('governance.trustee_access', { timeout: 30_000 }, () => {
  it('lasts 14 days unanswered, drops the address once taken up, and never comes back', async () => {
    await inTenant(async (client) => {
      const id = await insertRow(
        client,
        'governance.trustee_access',
        accessRow(tenant, member, person),
      );
      const again = insertStatement(
        client,
        'governance.trustee_access',
        accessRow(tenant, member, person),
      );
      expect(await outcome(client, again.text, again.values)).toBe('23505');
      const waiting = await client.query<{ days: number }>(
        `SELECT extract(day FROM expires_at - now())::int AS days
           FROM governance.trustee_access WHERE id = $1`,
        [id],
      );
      expect(waiting.rows[0]?.days).toBe(14);
      expect(
        await outcome(
          client,
          "UPDATE governance.trustee_access SET status = 'active' WHERE id = $1",
          [id],
        ),
      ).toBe('23514');
      const taken = await client.query<Record<string, unknown>>(
        `UPDATE governance.trustee_access SET status = 'active', membership_id = $2
          WHERE id = $1 RETURNING email, token_hash, accepted_at IS NOT NULL AS accepted`,
        [id, member],
      );
      expect(taken.rows[0]).toEqual({ email: null, token_hash: null, accepted: true });
      await client.query("UPDATE governance.trustee_access SET status = 'ended' WHERE id = $1", [
        id,
      ]);
      expect(
        await outcome(
          client,
          "UPDATE governance.trustee_access SET status = 'active' WHERE id = $1",
          [id],
        ),
      ).toBe('55000');
      expect(await outcome(client, again.text, again.values)).toBe('ok');
    });
  });

  it('gives one account one person', async () => {
    await inTenant(async (client) => {
      const account = await addMember(client, tenant, ['trustee']);
      const invite = async () =>
        insertRow(
          client,
          'governance.trustee_access',
          accessRow(tenant, member, await addPerson(client, tenant)),
        );
      const [first, second] = [await invite(), await invite()];
      const take = `UPDATE governance.trustee_access
                       SET status = 'active', membership_id = $2 WHERE id = $1`;
      await client.query(take, [first, account]);
      expect(await outcome(client, take, [second, account])).toBe('23505');
    });
  });
});

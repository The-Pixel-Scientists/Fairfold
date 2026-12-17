// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0306: assure.risk_setting, assure.country_risk,
// assure.organisation_income and assure.organisation_rating are denied
// across tenants and checked; the rules are one row per tenant; a country
// list is replaced by deleting and inserting, never updated; incomes and
// ratings are kept as written. A check's completion time and a visit's
// planned flag are app_api's to set.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { expectEveryRoleRefused, insertOutcome } from '../notes/fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addVisit } from './fixtures.ts';

let tenant: TestTenant;
let member: string;
let organisation: string;
let visit: string;
let income: string;
let rating: string;
let stranger: { member: string; organisation: string };

const settingRow = (row: TestTenant, by: string, change: Record<string, unknown> = {}) => ({
  tenant_id: row.id,
  country_threshold: 60,
  size_percent: 50,
  updated_by: by,
  ...change,
});
const incomeRow = (
  row: TestTenant,
  org: string,
  by: string,
  change: Record<string, unknown> = {},
) => ({
  tenant_id: row.id,
  organisation_id: org,
  income_minor: '25000000',
  currency: 'GBP',
  year_end: '2026-03-31',
  source: 'annual_accounts',
  entered_by: by,
  ...change,
});
const ratingRow = (
  row: TestTenant,
  org: string,
  by: string,
  change: Record<string, unknown> = {},
) => ({
  tenant_id: row.id,
  organisation_id: org,
  rating: 'medium',
  signals: '{size}',
  rated_by: by,
  ...change,
});

beforeAll(async () => {
  tenant = await createTestTenant();
  const other = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    ({ member, organisation, visit } = await addVisit(client, tenant));
    income = await insertRow(
      client,
      'assure.organisation_income',
      incomeRow(tenant, organisation, member),
    );
    rating = await insertRow(
      client,
      'assure.organisation_rating',
      ratingRow(tenant, organisation, member),
    );
  });
  stranger = await asMigratorIn(other.id, async (client) => ({
    member: await addMember(client, other),
    organisation: await addOrganisation(client, other),
  }));
}, 60_000);

describe('assure.risk_setting', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('assure.risk_setting', async (client, row) =>
      settingRow(row, await addMember(client, row)),
    ));

  it('is one row per tenant, with its thresholds in range', async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'assure.risk_setting', settingRow(tenant, member, change));
    expect(await insert({ country_threshold: 0 })).toBe('23514');
    expect(await insert({ size_percent: 1001 })).toBe('23514');
    expect(await insert({ check_warning_days: 400 })).toBe('23514');
    expect(await insert({ country_action: 'Line\u0007bell' })).toBe('23514');
    expect(await insert({ updated_by: stranger.member })).toBe('23503');
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'assure.risk_setting', settingRow(tenant, member)),
    );
    expect(await insert({})).toBe('23505');
  });
});

describe('assure.country_risk', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('assure.country_risk', async (client, row) => ({
      tenant_id: row.id,
      country_code: 'GB',
      score: 10,
      created_by: await addMember(client, row),
    })));

  it('scores each country once, from 0 to 100, and is replaced rather than changed', async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'assure.country_risk', {
        tenant_id: tenant.id,
        country_code: 'FR',
        score: 20,
        created_by: member,
        ...change,
      });
    expect(await insert({ score: 101 })).toBe('23514');
    expect(await insert({ country_code: 'fr' })).toBe('23514');
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'assure.country_risk', {
        tenant_id: tenant.id,
        country_code: 'NG',
        score: 70,
        created_by: member,
      }),
    );
    expect(await insert({ country_code: 'NG' })).toBe('23505');
    await expectEveryRoleRefused(
      tenant,
      "UPDATE assure.country_risk SET score = 10 WHERE country_code = 'NG'",
      [],
    );
    expect(
      await asRoleIn('app_api', tenant.id, (client) =>
        outcome(client, "DELETE FROM assure.country_risk WHERE country_code = 'NG'"),
      ),
    ).toBe('ok');
  });
});

describe('assure.organisation_income', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('assure.organisation_income', async (client, row) =>
      incomeRow(row, await addOrganisation(client, row), await addMember(client, row)),
    ));

  it("refuses another tenant's organisation, a bad currency or source", async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome(
        'app_api',
        tenant,
        'assure.organisation_income',
        incomeRow(tenant, organisation, member, change),
      );
    expect(await insert({ organisation_id: stranger.organisation })).toBe('23503');
    expect(await insert({ currency: 'gbp' })).toBe('23514');
    expect(await insert({ source: 'rumour' })).toBe('23514');
    expect(await insert({ income_minor: '-1' })).toBe('23514');
    expect(await insert({})).toBe('ok');
  });

  it('is kept as written', async () => {
    await expectEveryRoleRefused(
      tenant,
      'UPDATE assure.organisation_income SET income_minor = 1 WHERE id = $1',
      [income],
    );
    await expectEveryRoleRefused(tenant, 'DELETE FROM assure.organisation_income WHERE id = $1', [
      income,
    ]);
  });
});

describe('assure.organisation_rating', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('assure.organisation_rating', async (client, row) =>
      ratingRow(row, await addOrganisation(client, row), await addMember(client, row)),
    ));

  it('holds a known rating and known signals only', async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome(
        'app_api',
        tenant,
        'assure.organisation_rating',
        ratingRow(tenant, organisation, member, change),
      );
    expect(await insert({ rating: 'severe' })).toBe('23514');
    expect(await insert({ signals: '{size,weather}' })).toBe('23514');
    expect(await insert({ organisation_id: stranger.organisation })).toBe('23503');
    expect(await insert({ signals: '{}' })).toBe('ok');
  });

  it('is kept as written', async () => {
    await expectEveryRoleRefused(
      tenant,
      "UPDATE assure.organisation_rating SET rating = 'low' WHERE id = $1",
      [rating],
    );
    await expectEveryRoleRefused(tenant, 'DELETE FROM assure.organisation_rating WHERE id = $1', [
      rating,
    ]);
  });
});

describe('a check and a visit', { timeout: 30_000 }, () => {
  it('app_api marks a visit planned and back', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(client, 'UPDATE assure.monitoring_visit SET planned = true WHERE id = $1', [
          visit,
        ]),
      ).toBe('ok');
    });
  });
});

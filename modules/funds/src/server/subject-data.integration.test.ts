// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Subject access to Fund Accounting, against the test database. As
// app_worker, which answers it, a person is given the funds they gave and
// what they said about awards, and nobody else's. What they said is theirs
// though the fund has another donor now.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addFund, addStaff, donorViewRow } from '../../../../packages/db/test/funds/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { fundsSubjectData, subjectTables } from './subject-data.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly donor: string;
  readonly fund: string;
  /** The donor now of a fund that `donor` gave their view on. */
  readonly next: string;
  readonly view: string;
}

let worker: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

/** A donor with a fund and a view on an award from another's, and someone who has the same. */
async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const { id: member } = await addStaff(tenant);
  return asMigratorIn(tenant.id, async (client) => {
    const add = async () => {
      const donor = await addPerson(client, tenant);
      const next = await addPerson(client, tenant);
      const fund = await addFund(client, tenant, member, {
        donor_party_id: donor,
        keeps_capital: true,
        gifts_to_capital_changed_on: ['2026-06-01', '2026-09-01'],
        spend_by: '2030-03-31',
      });
      const passedOn = await addFund(client, tenant, member, { donor_party_id: next });
      const row = donorViewRow(
        tenant,
        member,
        { fund: passedOn, donor },
        { note: 'Synthetic words.' },
      );
      return { donor, fund, next, view: await insertRow(client, 'funds.donor_view', row) };
    };
    await add();
    return { tenant, ...(await add()) };
  });
}

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 60_000);

afterAll(() => worker.destroy());

const held = (tenant: TestTenant, party: string) =>
  withTenant(worker, trustedTenantId(tenant.id), (tx) => fundsSubjectData.subjectData(tx, party));

describe('fundsSubjectData', { timeout: 60_000 }, () => {
  it('gives a donor their funds and what they said, with every classified column', async () => {
    const data = await held(a.tenant, a.donor);
    expect(Object.keys(data)).toEqual(['funds.fund', 'funds.donor_view']);
    const [funds, views] = [data['funds.fund'], data['funds.donor_view']];
    expect(funds).toHaveLength(1);
    expect(views).toHaveLength(1);
    expect(Object.keys(funds?.[0] ?? {})).toEqual(
      subjectTables['funds.fund'].map(([name]) => `funds.fund.${name}`),
    );
    expect(Object.keys(views?.[0] ?? {})).toEqual(
      subjectTables['funds.donor_view'].map(([name]) => `funds.donor_view.${name}`),
    );
    const internal = (value: unknown) => ({ value, sensitivity: 'internal' });
    expect(funds?.[0]).toMatchObject({
      'funds.fund.id': internal(a.fund),
      'funds.fund.keeps_capital': internal(true),
      'funds.fund.gifts_to_capital_changed_on': internal('2026-06-01, 2026-09-01'),
      'funds.fund.spend_by': internal('2030-03-31'),
    });
    expect(views?.[0]).toMatchObject({
      'funds.donor_view.id': internal(a.view),
      'funds.donor_view.answer': internal('agreed'),
      'funds.donor_view.given_on': internal('2026-04-30'),
      'funds.donor_view.note': { value: 'Synthetic words.', sensitivity: 'personal' },
    });
  });

  it("gives a fund's next donor the fund, and not what the last one said", async () => {
    const data = await held(a.tenant, a.next);
    expect(data['funds.fund']).toHaveLength(1);
    expect(data['funds.donor_view']).toEqual([]);
  });

  it('gives nothing about someone who gave no fund, or is in another organisation', async () => {
    expect(await held(a.tenant, b.donor)).toEqual({ 'funds.fund': [], 'funds.donor_view': [] });
  });
});

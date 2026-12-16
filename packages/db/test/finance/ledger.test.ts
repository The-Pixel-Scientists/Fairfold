// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migrations 0302 and 0303: finance system references and the ledger
// export's layout. A reference is a short code that starts with a letter or
// digit, for one payee or one payment, once each; the session's own member
// sets it. A layout names each known column once, and one tenant has one.

import { beforeAll, describe, expect, it } from 'vitest';

import { committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication, submit } from '../grants/application-fixtures.ts';
import {
  asMigratorIn,
  insertStatement,
  outcome,
  createTestTenant,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addPayee, addRequest, addStaff, type Member } from './fixtures.ts';

let tenant: TestTenant;
let clerk: Member;
let other: Member;
let payee: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  [clerk, other] = await Promise.all([addStaff(tenant), addStaff(tenant)]);
  payee = await addPayee(tenant);
}, 60_000);

const reference = (change: Row = {}): Row => ({
  tenant_id: tenant.id,
  payee_party_id: payee,
  reference: 'SUP-0042',
  updated_by: clerk.id,
  ...change,
});

const layout = (change: Row = {}): Row => ({
  tenant_id: tenant.id,
  columns: ['date', 'amount', 'payee_name'],
  date_format: 'uk',
  amount_format: 'pence',
  header: false,
  updated_by: clerk.id,
  ...change,
});

/** What inserting `row` as `member` comes to, rolled back. */
const tried = (member: Member, table: string, row: Row) =>
  committedAs(tenant.id, member, async (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });

describe('finance references', { timeout: 60_000 }, () => {
  it('take a code that starts with a letter or digit, for one payee or one payment', async () => {
    expect(await tried(clerk, 'finance.reference', reference())).toBe('ok');
    for (const code of ['=SUM(A1)', '-12', ' A1', '', 'x'.repeat(61), 'Line\nbreak']) {
      expect(await tried(clerk, 'finance.reference', reference({ reference: code })), code).toBe(
        '23514',
      );
    }
    const request = await addRequest(tenant, payee, clerk);
    expect(
      await tried(clerk, 'finance.reference', reference({ payment_request_id: request })),
    ).toBe('23514');
    expect(
      await tried(
        clerk,
        'finance.reference',
        reference({ payee_party_id: null, payment_request_id: request }),
      ),
    ).toBe('ok');
  });

  it('keep one for each payee, set by the session’s own member', async () => {
    await committedAs(tenant.id, clerk, async (client) => {
      const { text, values } = insertStatement(client, 'finance.reference', reference());
      await client.query(text, values);
    });
    expect(await tried(clerk, 'finance.reference', reference({ reference: 'SUP-2' }))).toBe(
      '23505',
    );
    expect(
      await tried(
        other,
        'finance.reference',
        reference({ payee_party_id: await addPayee(tenant) }),
      ),
    ).toBe('42501');
  });
});

describe('the ledger layout', { timeout: 60_000 }, () => {
  it('names known columns, each once', async () => {
    expect(await tried(clerk, 'finance.ledger_layout', layout())).toBe('ok');
    expect(await tried(clerk, 'finance.ledger_layout', layout({ columns: ['date', 'date'] }))).toBe(
      '23514',
    );
    expect(await tried(clerk, 'finance.ledger_layout', layout({ columns: ['salary'] }))).toBe(
      '23514',
    );
    expect(await tried(clerk, 'finance.ledger_layout', layout({ columns: [] }))).toBe('23514');
  });
});

describe('a grant’s finance reference', { timeout: 60_000 }, () => {
  it("keeps each tenant's from every other tenant", async () => {
    await expectCrossTenantDenial('grants.finance_reference', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      await submit(client, id, parts.stages[0]);
      return {
        tenant_id: owner.id,
        application_id: id,
        reference: 'PRJ/2027/7',
        updated_by: parts.member,
      };
    });
  });

  it('takes one code for each application', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const row = {
        tenant_id: tenant.id,
        application_id: id,
        reference: 'PRJ-1',
        updated_by: parts.member,
      };
      const bad = insertStatement(client, 'grants.finance_reference', { ...row, reference: '@x' });
      expect(await outcome(client, bad.text, bad.values)).toBe('23514');
      const good = insertStatement(client, 'grants.finance_reference', row);
      await client.query(good.text, good.values);
      expect(await outcome(client, good.text, good.values)).toBe('23505');
    });
  });
});

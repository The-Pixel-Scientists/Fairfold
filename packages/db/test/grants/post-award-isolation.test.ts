// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0215: an award's agreement, its conditions, its variations and
// its closeout. Each tenant sees and changes only its own rows. Migration
// 0304: what kind a variation is, and money paid back. A move keeps the
// award, a writeback lowers it, and neither changes once asked for; a
// repayment keeps what was recorded and is voided once, by a member.
// Migration 0540: who signs an agreement, and that it waits for them all.
// Migration 0601: what each offer of it said.

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
} from '../tenants.ts';
import type { TestTenant } from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';
import { aVariationRequest } from './variation-fixtures.ts';

describe('the post-award grants tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's agreements from every other tenant", async () => {
    await expectCrossTenantDenial('grants.agreement', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        terms: 'Spend the grant on the project.',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it("keeps each tenant's award conditions from every other tenant", async () => {
    await expectCrossTenantDenial('grants.award_condition', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        title: 'A signed mandate',
        position: 1 + Math.floor(Math.random() * 1_000_000),
        created_by: parts.member,
      };
    });
  });

  it("keeps each tenant's variations from every other tenant", async () => {
    await expectCrossTenantDenial('grants.variation', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        reason: 'The project grew.',
        award_before_minor: 1_000_000,
        award_after_minor: 1_200_000,
        payments: JSON.stringify([]),
        approval_request_id: await aVariationRequest(owner),
        created_by: parts.member,
      };
    });
  });

  it("keeps each tenant's closeouts from every other tenant", async () => {
    await expectCrossTenantDenial('grants.closeout', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        award_minor: 1_000_000,
        paid_minor: 1_000_000,
        released_minor: 0,
        underspend_minor: 0,
        closed_by: parts.member,
      };
    });
  });
});

describe('who signs an agreement', { timeout: 60_000 }, () => {
  /** An agreement offered to this many people, and the applicant who may sign it. */
  async function offered(client: pg.ClientBase, tenant: TestTenant, needed: number) {
    const { id, parts } = await addApplication(client, tenant);
    const agreement = await insertRow(client, 'grants.agreement', {
      tenant_id: tenant.id,
      application_id: id,
      terms: 'Spend the grant on the project.',
      signatures_needed: needed,
      created_by: parts.member,
      updated_by: parts.member,
    });
    await client.query(
      `UPDATE grants.agreement SET state = 'offered', offered_at = now(), offered_by = $2
        WHERE id = $1`,
      [agreement, parts.member],
    );
    return { id, parts, agreement };
  }

  it("keeps each tenant's signatures and usual number from every other tenant", async () => {
    await expectCrossTenantDenial('grants.agreement_signature', async (client, owner) => {
      const { parts, agreement } = await offered(client, owner, 1);
      return { tenant_id: owner.id, agreement_id: agreement, person_id: parts.person };
    });
    await expectCrossTenantDenial('grants.agreement_offer', async (client, owner) => {
      const { parts, agreement } = await offered(client, owner, 1);
      return {
        tenant_id: owner.id,
        agreement_id: agreement,
        offer: 2 + Math.floor(Math.random() * 1_000_000),
        terms: 'Spend the grant on the project.',
        signatures_needed: 1,
        offered_at: new Date(),
        offered_by: parts.member,
      };
    });
    await expectCrossTenantDenial('grants.agreement_setting', async (client, owner) => ({
      tenant_id: owner.id,
      signatures_needed: 2,
      updated_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it('waits for every signature it needs, whoever asks, and takes one only from those who may', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts, agreement } = await offered(client, tenant, 2);
      const signature = (person: string) => ({
        tenant_id: tenant.id,
        agreement_id: agreement,
        person_id: person,
        role: 'Trustee',
      });
      const trySigning = (person: string) => {
        const { text, values } = insertStatement(
          client,
          'grants.agreement_signature',
          signature(person),
        );
        return outcome(client, text, values);
      };
      const sign = (person: string) =>
        insertRow(client, 'grants.agreement_signature', signature(person));
      const accept = () =>
        outcome(client, `UPDATE grants.agreement SET state = 'accepted' WHERE id = $1`, [
          agreement,
        ]);
      const other = await addPerson(client, tenant);
      expect(await accept()).toBe('23514');
      expect(await trySigning(other)).toBe('23514');
      await sign(parts.person);
      expect(await trySigning(parts.person)).toBe('23505');
      expect(await accept()).toBe('23514');
      await insertRow(client, 'grants.application_colleague', {
        tenant_id: tenant.id,
        application_id: id,
        email: 'colleague@example.org',
        may_submit: true,
        invited_by: parts.member,
      });
      await client.query(
        `UPDATE grants.application_colleague SET person_id = $2, accepted_at = now()
          WHERE application_id = $1`,
        [id, other],
      );
      await sign(other);
      expect(
        await outcome(
          client,
          `UPDATE grants.agreement_signature SET role = 'Chair' WHERE agreement_id = $1`,
          [agreement],
        ),
      ).toBe('23514');
      expect(
        await outcome(client, 'UPDATE grants.agreement SET signatures_needed = 1 WHERE id = $1', [
          agreement,
        ]),
      ).toBe('23514');

      // A condition added now is not what either of them signed.
      await insertRow(client, 'grants.award_condition', {
        tenant_id: tenant.id,
        application_id: id,
        title: 'A signed mandate',
        position: 1,
        created_by: parts.member,
      });
      expect(await accept()).toBe('23514');
      await sign(parts.person);
      await sign(other);
      expect(await accept()).toBe('ok');
    });
  });
});

describe('the kind of a variation', { timeout: 60_000 }, () => {
  it('keeps the award for a move, lowers it for a writeback, and stays as asked', async () => {
    const tenant = await createTestTenant();
    const request = await aVariationRequest(tenant);
    const second = await aVariationRequest(tenant);
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const row = (change: Record<string, unknown>) => ({
        tenant_id: tenant.id,
        application_id: id,
        reason: 'The grantee asked.',
        award_before_minor: 1_000_000,
        award_after_minor: 1_000_000,
        payments: JSON.stringify([]),
        approval_request_id: request,
        created_by: parts.member,
        ...change,
      });
      const attempt = (change: Record<string, unknown>) => {
        const statement = insertStatement(client, 'grants.variation', row(change));
        return outcome(client, statement.text, statement.values);
      };
      expect(await attempt({ kind: 'move', award_after_minor: 900_000 })).toBe('23514');
      expect(await attempt({ kind: 'writeback' })).toBe('23514');
      expect(await attempt({ kind: 'writeback', award_after_minor: 1_100_000 })).toBe('23514');
      expect(await attempt({ kind: 'refund' })).toBe('23514');
      expect(await attempt({ kind: 'move' })).toBe('ok');
      expect(await attempt({ kind: 'writeback', award_after_minor: 900_000 })).toBe('ok');

      const variation = await insertRow(
        client,
        'grants.variation',
        row({ kind: 'move', approval_request_id: second }),
      );
      expect(
        await outcome(client, `UPDATE grants.variation SET kind = 'change' WHERE id = $1`, [
          variation,
        ]),
      ).toBe('23514');
    });
  });
});

describe('money paid back on an award', { timeout: 60_000 }, () => {
  it("keeps each tenant's repayments from every other tenant", async () => {
    await expectCrossTenantDenial('grants.repayment', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        amount_minor: 25_000,
        received_on: '2027-03-31',
        created_by: parts.member,
      };
    });
  });

  it('keeps what was recorded, and is voided once with who and when', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const row = {
        tenant_id: tenant.id,
        application_id: id,
        amount_minor: 25_000,
        received_on: '2027-03-31',
        created_by: parts.member,
      };
      const attempt = (change: Record<string, unknown>) => {
        const statement = insertStatement(client, 'grants.repayment', { ...row, ...change });
        return outcome(client, statement.text, statement.values);
      };
      expect(await attempt({ amount_minor: 0 })).toBe('23514');
      expect(await attempt({ reference: '=SUM(A1)' })).toBe('23514');
      expect(await attempt({ received_on: '1999-12-31' })).toBe('23514');
      expect(await attempt({ note: 'Returned' + String.fromCharCode(0x200b) })).toBe('23514');
      expect(await attempt({ status: 'voided' })).toBe('23514');

      const repayment = await insertRow(client, 'grants.repayment', {
        ...row,
        reference: 'BACS 0331',
      });
      expect(
        await outcome(client, 'UPDATE grants.repayment SET amount_minor = 1 WHERE id = $1', [
          repayment,
        ]),
      ).toBe('23514');
      expect(
        await outcome(client, `UPDATE grants.repayment SET status = 'voided' WHERE id = $1`, [
          repayment,
        ]),
      ).toBe('23514');
      await client.query(
        `UPDATE grants.repayment SET status = 'voided', voided_by = $2 WHERE id = $1`,
        [repayment, parts.member],
      );
      const { rows } = await client.query<{ voided_at: Date | null }>(
        'SELECT voided_at FROM grants.repayment WHERE id = $1',
        [repayment],
      );
      expect(rows[0]?.voided_at).toBeInstanceOf(Date);
      expect(
        await outcome(
          client,
          `UPDATE grants.repayment SET status = 'recorded', voided_by = NULL WHERE id = $1`,
          [repayment],
        ),
      ).toBe('23514');
    });
  });
});

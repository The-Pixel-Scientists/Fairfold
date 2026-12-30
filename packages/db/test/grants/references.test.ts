// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0532: who an applicant names, who is asked for a reference and
// what they write. Each tenant sees and changes only its own, an answered
// reference never changes, and nothing is added about an erased applicant.
// The erasure job deletes them without reading what a referee wrote.

import { randomBytes } from 'node:crypto';

import type pg from 'pg';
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
  type TestTenant,
} from '../tenants.ts';
import { addSubmission, type Submission } from './decision-fixtures.ts';

const CHECK = '23514';
const TWICE = '23505';
const DENIED = '42501';
const FINAL = '55000';

const refereeRow = (tenant: TestTenant, { application, manager }: Submission, more: Row = {}) => ({
  tenant_id: tenant.id,
  application_id: application,
  name: 'Rowan Referee',
  email: 'rowan@example.org',
  capacity: 'A partner on their last project',
  ask_first: false,
  created_by: manager,
  ...more,
});

const askedRow = (tenant: TestTenant, { application, manager }: Submission, more: Row = {}) => ({
  tenant_id: tenant.id,
  application_id: application,
  name: 'Rowan Referee',
  email: 'rowan@example.org',
  capacity: '',
  token_hash: randomBytes(32),
  created_by: manager,
  updated_by: manager,
  ...more,
});

const answerRow = (tenant: TestTenant, reference: string, more: Row = {}) => ({
  tenant_id: tenant.id,
  reference_id: reference,
  position: 0,
  question: 'How do you know them?',
  ...more,
});

async function applied() {
  const tenant = await createTestTenant();
  const submission = await asMigratorIn(tenant.id, (client) => addSubmission(client, tenant));
  return { tenant, submission };
}

/** What a write gives: `ok`, or the code the database refuses it with. */
const inserting = (client: pg.ClientBase, table: string, row: Row) => {
  const { text, values } = insertStatement(client, table, row);
  return outcome(client, text, values);
};

const erase = async (client: pg.ClientBase, person: string) => {
  await client.query(
    `UPDATE party.person
        SET given_name = NULL, family_name = NULL, phone = NULL, user_id = NULL,
            email = id::text || '@erased.invalid'
      WHERE id = $1`,
    [person],
  );
  await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [person]);
};

describe('references for applicants', { timeout: 60_000 }, () => {
  it("keeps each tenant's referees, references and questions from every other tenant", async () => {
    await expectCrossTenantDenial('grants.named_referee', async (client, owner) =>
      refereeRow(owner, await addSubmission(client, owner)),
    );
    await expectCrossTenantDenial('grants.reference', async (client, owner) =>
      askedRow(owner, await addSubmission(client, owner)),
    );
    await expectCrossTenantDenial('grants.reference_answer', async (client, owner) => {
      const row = askedRow(owner, await addSubmission(client, owner));
      return answerRow(owner, await insertRow(client, 'grants.reference', row));
    });
    await expectCrossTenantDenial('grants.reference_setting', async (client, owner) => ({
      tenant_id: owner.id,
      questions: ['How do you know them?'],
      updated_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it('names one person once for an application, and never changes who they are', async () => {
    const { tenant, submission } = await applied();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'grants.named_referee', refereeRow(tenant, submission));
      const again = refereeRow(tenant, submission, { email: 'ROWAN@example.org' });
      expect(await inserting(client, 'grants.named_referee', again)).toBe(TWICE);
      const nobody = refereeRow(tenant, submission, { name: ' ', email: 'other@example.org' });
      expect(await inserting(client, 'grants.named_referee', nobody)).toBe(CHECK);
      const change = "UPDATE grants.named_referee SET name = 'Someone Else' WHERE id = $1";
      expect(await outcome(client, change, [id])).toBe(DENIED);
      const remove = 'DELETE FROM grants.named_referee WHERE id = $1';
      expect(await outcome(client, remove, [id])).toBe('ok');
    });
  });

  it('keeps a link’s hash only while the answer is waited for, and then changes nothing', async () => {
    const { tenant, submission } = await applied();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'grants.reference', askedRow(tenant, submission));
      const twice = askedRow(tenant, submission, { email: 'Rowan@Example.org' });
      expect(await inserting(client, 'grants.reference', twice)).toBe(TWICE);
      const answer = await insertRow(client, 'grants.reference_answer', answerRow(tenant, id));

      const change = (statement: string, of = id) => outcome(client, statement, [of]);
      const write = "UPDATE grants.reference_answer SET answer = 'Synthetic words' WHERE id = $1";
      const give = `UPDATE grants.reference
                       SET status = 'given', token_hash = NULL, answered_at = now() WHERE id = $1`;
      expect(await change("UPDATE grants.reference SET status = 'given' WHERE id = $1")).toBe(
        CHECK,
      );
      expect(await change('UPDATE grants.reference SET asks = 6 WHERE id = $1')).toBe(CHECK);
      expect(await change("UPDATE grants.reference SET name = 'Another' WHERE id = $1")).toBe(
        DENIED,
      );
      await client.query(write, [answer]);
      await client.query(give, [id]);
      expect(await change(write, answer)).toBe(FINAL);
      expect(await change('UPDATE grants.reference SET asks = 2 WHERE id = $1')).toBe(FINAL);
      const late = answerRow(tenant, id, { position: 1 });
      expect(await inserting(client, 'grants.reference_answer', late)).toBe(FINAL);
    });
  });

  it('lets the worker say that it reminded somebody, and nothing else about them', async () => {
    const { tenant, submission } = await applied();
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'grants.reference', askedRow(tenant, submission)),
    );
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const worker = (statement: string) => outcome(client, statement, [id]);
      const read = 'SELECT name, email, expires_at FROM grants.reference WHERE id = $1';
      expect(await worker(read)).toBe('ok');
      for (const column of ['project', 'capacity', 'token_hash']) {
        const hidden = `SELECT ${column} FROM grants.reference WHERE id = $1`;
        expect(await worker(hidden)).toBe(DENIED);
      }
      const moved = 'UPDATE grants.reference SET expires_at = now() WHERE id = $1';
      expect(await worker(moved)).toBe(DENIED);
      expect(await worker('UPDATE grants.reference SET reminded_at = now() WHERE id = $1')).toBe(
        'ok',
      );
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const long = { email: 'long@example.org', project: 'a'.repeat(301) };
      const row = askedRow(tenant, submission, long);
      expect(await inserting(client, 'grants.reference', row)).toBe(CHECK);
      const lines = askedRow(tenant, submission, { ...long, project: 'One\nTwo' });
      expect(await inserting(client, 'grants.reference', lines)).toBe(CHECK);
    });
  });

  it('takes the questions an organisation asks, in order, and no more than twenty', async () => {
    const { tenant, submission } = await applied();
    const setting = (questions: readonly (string | null)[]) => ({
      tenant_id: tenant.id,
      questions: [...questions],
      updated_by: submission.manager,
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      for (const bad of [[''], [null], Array.from({ length: 21 }, (_, at) => `Q${String(at)}`)]) {
        expect(await inserting(client, 'grants.reference_setting', setting(bad))).toBe(CHECK);
      }
      await insertRow(client, 'grants.reference_setting', setting(['One', 'Two']));
      expect(await inserting(client, 'grants.reference_setting', setting([]))).toBe(TWICE);
    });
  });

  it('adds nothing about an erased applicant, and lets the erasure job delete without reading', async () => {
    const { tenant, submission } = await applied();
    const ids = await asMigratorIn(tenant.id, async (client) => {
      const reference = await insertRow(client, 'grants.reference', askedRow(tenant, submission));
      return {
        named: await insertRow(client, 'grants.named_referee', refereeRow(tenant, submission)),
        answer: await insertRow(client, 'grants.reference_answer', answerRow(tenant, reference)),
        reference,
      };
    });
    const removing = [
      ['DELETE FROM grants.reference_answer WHERE reference_id = $1', ids.reference],
      ['DELETE FROM grants.reference WHERE id = $1', ids.reference],
      ['DELETE FROM grants.named_referee WHERE id = $1', ids.named],
    ] as const;
    await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ person: string }>(
        'SELECT applicant_person_id AS person FROM grants.application WHERE id = $1',
        [submission.application],
      );
      await erase(client, rows[0]?.person ?? '');
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const other = { email: 'other@example.org' };
      const named = refereeRow(tenant, submission, other);
      expect(await inserting(client, 'grants.named_referee', named)).toBe(FINAL);
      const asked = askedRow(tenant, submission, other);
      expect(await inserting(client, 'grants.reference', asked)).toBe(FINAL);
      const write = "UPDATE grants.reference_answer SET answer = 'Late' WHERE id = $1";
      expect(await outcome(client, write, [ids.answer])).toBe(FINAL);
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const [statement, id] of removing) {
        await client.query(statement, [id]);
      }
      expect(await outcome(client, 'SELECT answer FROM grants.reference_answer')).toBe(DENIED);
    });
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0300: sending a submitted application back for changes. Each
// tenant sees only its own revisions; one is open at a time; only a
// submitted application is sent back; while one is open the application's
// answers change, and its status, stage and submission never do; once
// closed a revision never changes.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { staffMessage } from '../notes/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addApplication, submit } from './application-fixtures.ts';

let tenant: TestTenant;

async function aSubmitted(client: pg.ClientBase, owner: TestTenant) {
  const { id, parts } = await addApplication(client, owner);
  await submit(client, id, parts.stages[0]);
  const thread = await insertRow(client, 'app.message_thread', {
    tenant_id: owner.id,
    subject: 'Synthetic',
  });
  const message = await insertRow(client, 'app.message', staffMessage(owner, thread, parts.member));
  return { id, member: parts.member, message, stage: parts.stages[0] };
}

const revisionRow = (owner: TestTenant, made: Awaited<ReturnType<typeof aSubmitted>>) => ({
  tenant_id: owner.id,
  application_id: made.id,
  message_id: made.message,
  answers_version_before: 1,
  requested_by: made.member,
});

beforeAll(async () => {
  tenant = await createTestTenant();
});

describe('grants.application_revision', { timeout: 60_000 }, () => {
  it("keeps each tenant's revisions from every other tenant", async () => {
    await expectCrossTenantDenial('grants.application_revision', async (client, owner) =>
      revisionRow(owner, await aSubmitted(client, owner)),
    );
  });

  it('opens a submitted application to new answers until the revision closes', async () => {
    const made = await asMigratorIn(tenant.id, (client) => aSubmitted(client, tenant));
    await asRoleIn('app_api', tenant.id, async (client) => {
      const write = `UPDATE grants.application SET answers = '{"f_name": "Changed"}', answers_version = answers_version + 1 WHERE id = $1`;
      expect(await outcome(client, write, [made.id])).toBe('55000');
      const revision = await insertRow(
        client,
        'grants.application_revision',
        revisionRow(tenant, made),
      );
      expect(
        await outcome(
          client,
          'INSERT INTO grants.application_revision (tenant_id, application_id, message_id, answers_version_before, requested_by) VALUES ($1, $2, $3, 1, $4)',
          [tenant.id, made.id, made.message, made.member],
        ),
      ).toBe('23505');
      expect(await outcome(client, write, [made.id])).toBe('ok');
      expect(
        await outcome(client, 'UPDATE grants.application SET submitted_late = true WHERE id = $1', [
          made.id,
        ]),
      ).toBe('55000');
      expect(
        await outcome(client, "UPDATE grants.application SET status = 'draft' WHERE id = $1", [
          made.id,
        ]),
      ).not.toBe('ok');
      expect(
        await outcome(
          client,
          "UPDATE grants.application_revision SET changed_fields = '{f_name}' WHERE id = $1",
          [revision],
        ),
      ).toBe('ok');
      expect(
        await outcome(
          client,
          "UPDATE grants.application_revision SET closing = 'resubmitted', closed_by = $2, answers_version_after = 2 WHERE id = $1",
          [revision, made.member],
        ),
      ).toBe('ok');
      await client.query(
        "UPDATE grants.application_revision SET closing = 'resubmitted', closed_by = $2, answers_version_after = 2 WHERE id = $1",
        [revision, made.member],
      );
      const closed = await client.query<{ closed_at: Date | null }>(
        'SELECT closed_at FROM grants.application_revision WHERE id = $1',
        [revision],
      );
      expect(closed.rows[0]?.closed_at).not.toBeNull();
      expect(
        await outcome(
          client,
          "UPDATE grants.application_revision SET changed_fields = '{}' WHERE id = $1",
          [revision],
        ),
      ).toBe('55000');
      expect(await outcome(client, write, [made.id])).toBe('55000');
      expect(
        await outcome(client, 'DELETE FROM grants.application_revision WHERE id = $1', [revision]),
      ).toBe('42501');
    });
  });

  it('refuses to send back a draft', async () => {
    const draft = await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const thread = await insertRow(client, 'app.message_thread', {
        tenant_id: tenant.id,
        subject: 'Synthetic',
      });
      const message = await insertRow(
        client,
        'app.message',
        staffMessage(tenant, thread, parts.member),
      );
      return { id, member: parts.member, message, stage: parts.stages[0] };
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          'INSERT INTO grants.application_revision (tenant_id, application_id, message_id, answers_version_before, requested_by) VALUES ($1, $2, $3, 1, $4)',
          [tenant.id, draft.id, draft.message, draft.member],
        ),
      ).toBe('55000');
    });
  });
});

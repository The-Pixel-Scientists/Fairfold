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
import { addApplication, addFile, submit } from './application-fixtures.ts';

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

  it("keeps each tenant's kept answers from every other tenant, never changed (migration 0610)", async () => {
    await expectCrossTenantDenial('grants.submitted_answers', async (client, owner) => {
      const made = await aSubmitted(client, owner);
      return {
        tenant_id: owner.id,
        application_id: made.id,
        revision_id: await insertRow(
          client,
          'grants.application_revision',
          revisionRow(owner, made),
        ),
        answers_version: 1,
        answers: '{"f_name": "First"}',
      };
    });
    const made = await asMigratorIn(tenant.id, (client) => aSubmitted(client, tenant));
    await asRoleIn('app_api', tenant.id, async (client) => {
      const revision = await insertRow(
        client,
        'grants.application_revision',
        revisionRow(tenant, made),
      );
      const kept = await insertRow(client, 'grants.submitted_answers', {
        tenant_id: tenant.id,
        application_id: made.id,
        revision_id: revision,
        answers_version: 1,
        answers: '{"f_name": "First"}',
      });
      for (const change of [
        `UPDATE grants.submitted_answers SET answers = '{}' WHERE id = $1`,
        'DELETE FROM grants.submitted_answers WHERE id = $1',
      ]) {
        expect(await outcome(client, change, [kept]), change).toBe('42501');
      }
    });
  });

  it('marks a file removed while the application is open for changes, once, and lets nothing go', async () => {
    const { made, file, link } = await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const own = await addFile(client, tenant, parts.member);
      const linked = await insertRow(client, 'grants.application_file', {
        tenant_id: tenant.id,
        application_id: id,
        file_id: own,
        field_id: 'f_accounts',
        created_by: parts.member,
      });
      await submit(client, id, parts.stages[0]);
      const thread = await insertRow(client, 'app.message_thread', {
        tenant_id: tenant.id,
        subject: 'Synthetic',
      });
      const message = await insertRow(
        client,
        'app.message',
        staffMessage(tenant, thread, parts.member),
      );
      return { made: { id, member: parts.member, message }, file: own, link: linked };
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const mark = 'UPDATE grants.application_file SET removed_at = now() WHERE id = $1';
      expect(await outcome(client, mark, [link])).toBe('55000');
      await insertRow(client, 'grants.application_revision', {
        tenant_id: tenant.id,
        application_id: made.id,
        message_id: made.message,
        answers_version_before: 1,
        requested_by: made.member,
      });
      await client.query(mark, [link]);
      const back = 'UPDATE grants.application_file SET removed_at = NULL WHERE id = $1';
      expect(await outcome(client, back, [link])).toBe('55000');
      // It goes back only with the submitted answers that name it (migration 0740).
      const revision = (
        await client.query<{ id: string }>(
          'SELECT id FROM grants.application_revision WHERE application_id = $1',
          [made.id],
        )
      ).rows[0]?.id;
      const kept = (unsent: boolean, name: string) => ({
        tenant_id: tenant.id,
        application_id: made.id,
        revision_id: revision,
        answers_version: 1,
        answers: JSON.stringify({ f_accounts: [name] }),
        unsent,
      });
      await insertRow(client, 'grants.submitted_answers', kept(true, file));
      expect(await outcome(client, back, [link])).toBe('55000');
      await insertRow(client, 'grants.submitted_answers', kept(false, file));
      expect(await outcome(client, back, [link])).toBe('ok');
      const { rows } = await client.query<{ released_at: Date | null }>(
        'SELECT released_at FROM app.file WHERE id = $1',
        [file],
      );
      expect(rows[0]?.released_at).toBeNull();
    });
  });
});

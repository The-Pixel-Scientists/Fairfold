// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0133: the progress reports an award owes. Each tenant sees only
// its own; app_api schedules, updates the state of and removes them, but
// never changes a title; and the checks keep a report's state in step with
// when it was sent and reviewed. Migration 0231: app_api saves a grantee's
// answers; app_worker only takes them from an erased grantee's. Migration
// 0490: app_api moves a due date, once the reason is kept.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { staffMessage } from '../notes/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';

let tenant: TestTenant;
let application: string;
let member: string;
let message: string;

const reportRow = (
  owner: TestTenant,
  applicationId: string,
  by: string,
  change: Row = {},
): Row => ({
  tenant_id: owner.id,
  application_id: applicationId,
  title: 'Year 1 report',
  due_on: '2027-06-30',
  created_by: by,
  ...change,
});

async function anApplication(client: pg.ClientBase, owner: TestTenant) {
  const { id, parts } = await addApplication(client, owner);
  return { id, member: parts.member };
}

beforeAll(async () => {
  tenant = await createTestTenant();
  ({ id: application, member } = await asMigratorIn(tenant.id, (client) =>
    anApplication(client, tenant),
  ));
  message = await asMigratorIn(tenant.id, async (client) => {
    const thread = await insertRow(client, 'app.message_thread', {
      tenant_id: tenant.id,
      subject: 'Synthetic',
    });
    return insertRow(client, 'app.message', staffMessage(tenant, thread, member));
  });
});

describe('grants.progress_report', { timeout: 30_000 }, () => {
  it("keeps each tenant's reports from every other tenant", async () => {
    await expectCrossTenantDenial('grants.progress_report', async (client, owner) => {
      const made = await anApplication(client, owner);
      return reportRow(owner, made.id, made.member);
    });
  });

  it('lets app_api send, review and remove a report, never change its title, or its date without a reason', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(
        client,
        'grants.progress_report',
        reportRow(tenant, application, member),
      );
      expect(
        await outcome(client, "UPDATE grants.progress_report SET title = 'Other' WHERE id = $1", [
          id,
        ]),
      ).toBe('42501');
      expect(
        await outcome(
          client,
          "UPDATE grants.progress_report SET due_on = '2027-07-01' WHERE id = $1",
          [id],
        ),
      ).toBe('23514');
      await insertRow(client, 'grants.report_date_change', {
        tenant_id: tenant.id,
        report_id: id,
        due_before: '2027-06-30',
        due_after: '2027-07-01',
        reason: 'The figures come a day later.',
        created_by: member,
      });
      const moved = await client.query(
        "UPDATE grants.progress_report SET due_on = '2027-07-01' WHERE id = $1",
        [id],
      );
      expect(moved.rowCount).toBe(1);
      const sent = await client.query(
        "UPDATE grants.progress_report SET state = 'submitted', submitted_at = now(), submitted_message_id = $2 WHERE id = $1",
        [id, message],
      );
      expect(sent.rowCount).toBe(1);
      expect(
        await outcome(
          client,
          "UPDATE grants.progress_report SET state = 'accepted' WHERE id = $1",
          [id],
        ),
      ).toBe('23514');
      const returned = await client.query(
        "UPDATE grants.progress_report SET state = 'returned', reviewed_at = now(), reviewed_by = $2 WHERE id = $1",
        [id, member],
      );
      expect(returned.rowCount).toBe(1);
      const removed = await client.query('DELETE FROM grants.progress_report WHERE id = $1', [id]);
      expect(removed.rowCount).toBe(1);
    });
  });

  it("lets app_api save a live grantee's answers, and app_worker never change them", async () => {
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'grants.progress_report',
        reportRow(tenant, application, member, { answers: JSON.stringify({ f_report: 'Draft' }) }),
      ),
    );
    const write = `UPDATE grants.progress_report SET answers = '{"f_report": "Going well"}' WHERE id = $1`;
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, write, [id])).toBe('ok');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const drop = `UPDATE grants.progress_report SET answers = answers - 'f_report' WHERE id = $1`;
      expect(await outcome(client, drop, [id])).toBe('55000');
    });
  });

  it.each([
    ['accepts a report not yet sent', {}, 'ok'],
    ['refuses an empty title', { title: '' }, '23514'],
    ['refuses an untrimmed title', { title: 'Year 1 report ' }, '23514'],
    ['refuses a title with a line break', { title: 'Year 1\nreport' }, '23514'],
    ['refuses a title of 121 characters', { title: 'a'.repeat(121) }, '23514'],
    ['accepts the period it covers', { covers_from: '2026-07-01', covers_to: '2027-06-30' }, 'ok'],
    ['refuses half a period', { covers_from: '2026-07-01' }, '23514'],
    [
      'refuses a period that ends before it starts',
      { covers_from: '2027-07-01', covers_to: '2027-06-30' },
      '23514',
    ],
    ['refuses a state it does not know', { state: 'late' }, '23514'],
    ['refuses a sent report with no time sent', { state: 'submitted' }, '23514'],
    [
      'refuses a reviewed report with no reviewer',
      { state: 'accepted', submitted_at: '2027-06-01T09:00:00Z' },
      '23514',
    ],
  ])('%s', async (_, change: Row, expected) => {
    await asMigratorIn(tenant.id, async (client) => {
      const row = reportRow(tenant, application, member, {
        ...change,
        ...(change.submitted_at === undefined ? {} : { submitted_message_id: message }),
      });
      const statement = insertStatement(client, 'grants.progress_report', row);
      expect(await outcome(client, statement.text, statement.values)).toBe(expected);
    });
  });
});

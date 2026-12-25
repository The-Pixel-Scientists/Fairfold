// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Retention of privacy records (migration 0435, ADR 0070): app.apply_retention
// deletes a rights request with all that hangs on it once it has been closed
// for the period, a lifted legal hold, and a breach nobody has touched for
// the period, six years unless the tenant has set its own. It keeps open
// requests, and closed ones from a person under an open hold.

import type pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { rowsOf } from '../erasure/fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addPrivacyParts,
  assessmentRow,
  eventRow,
  fromPortal,
  holdRow,
  messageRow,
  reminderRow,
  requestFileRow,
  requestRow,
  taskRow,
  type PrivacyParts,
} from './fixtures.ts';

const YEARS_7 = 7 * 365;

let tenant: TestTenant;
let parts: PrivacyParts;

beforeEach(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addPrivacyParts(client, tenant));
}, 60_000);

/** Runs `sql` with the triggers that stamp times and guard rows off, as migrator. */
async function past(client: pg.ClientBase, table: string, sql: string, values: unknown[]) {
  await client.query(`ALTER TABLE privacy.${table} DISABLE TRIGGER USER`);
  await client.query(sql, values);
  await client.query(`ALTER TABLE privacy.${table} ENABLE TRIGGER USER`);
}

/** A request closed `days` ago, with a message, a task and a reminder. */
const closedRequest = (days: number, person = parts.person) =>
  asMigratorIn(tenant.id, async (client) => {
    const { member } = parts;
    const request = await insertRow(
      client,
      'privacy.rights_request',
      requestRow(tenant, person, member),
    );
    await insertRow(client, 'privacy.request_message', messageRow(tenant, request, member));
    await insertRow(client, 'privacy.request_task', taskRow(tenant, request, member));
    await insertRow(client, 'privacy.request_reminder', {
      tenant_id: tenant.id,
      request_id: request,
      kind: 'received',
      due_on: '2026-12-02',
      recipient_membership_id: member,
    });
    const event = await insertRow(
      client,
      'privacy.request_clock_event',
      eventRow(tenant, request, member, { kind: 'closed', reason_code: 'completed' }),
    );
    await client.query("UPDATE privacy.rights_request SET clock_state = 'closed' WHERE id = $1", [
      request,
    ]);
    await past(
      client,
      'request_clock_event',
      'UPDATE privacy.request_clock_event SET created_at = now() - make_interval(days => $2) WHERE id = $1',
      [event, days],
    );
    return request;
  });

const hold = (days: number | null) =>
  asMigratorIn(tenant.id, async (client) => {
    const id = await insertRow(
      client,
      'privacy.legal_hold',
      holdRow(tenant, parts.person, parts.member),
    );
    if (days !== null) {
      await past(
        client,
        'legal_hold',
        `UPDATE privacy.legal_hold
            SET lifted_by = created_by, lifted_at = now() - make_interval(days => $2) WHERE id = $1`,
        [id, days],
      );
    }
    return id;
  });

const setPeriod = (policy: string, days: number) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.retention_policy', {
      tenant_id: tenant.id,
      policy,
      days,
      created_by: parts.member,
      updated_by: parts.member,
    }),
  );

/** What the sweep's call deletes from each target, as app_worker. */
const apply = async (policy: string) =>
  withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows } = await client.query<{ target: string; deleted: number }>(
      'SELECT target, deleted FROM app.apply_retention($1)',
      [policy],
    );
    await client.query('COMMIT');
    return Object.fromEntries(
      rows.map(({ target, deleted }) => [target.replace('privacy.', ''), deleted]),
    );
  });

const NOTHING = {
  request_file: 0,
  request_message: 0,
  request_reminder: 0,
  request_task: 0,
  request_clock_event: 0,
  rights_request: 0,
  legal_hold: 0,
};
const ONE_REQUEST = {
  request_file: 0,
  request_message: 1,
  request_reminder: 1,
  request_task: 1,
  request_clock_event: 1,
  rights_request: 1,
  legal_hold: 0,
};

describe("app.apply_retention('privacy_rights_request')", { timeout: 60_000 }, () => {
  it('deletes a request six years after it closed, with all that hangs on it, and says so', async () => {
    await closedRequest(YEARS_7);
    await closedRequest(5 * 365);
    expect(await apply('privacy_rights_request')).toEqual(ONE_REQUEST);
    expect(await apply('privacy_rights_request')).toEqual(NOTHING);
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<{ target: string }>(
        `SELECT changes ->> 'target' AS target FROM app.audit_event
          WHERE action = 'platform.retention.applied' ORDER BY 1`,
      ),
    );
    expect(rows.map(({ target }) => target)).toEqual([
      'privacy.request_clock_event',
      'privacy.request_message',
      'privacy.request_reminder',
      'privacy.request_task',
      'privacy.rights_request',
    ]);
  });

  it("follows the tenant's own period, which is never under a year", async () => {
    await closedRequest(400);
    await setPeriod('privacy_rights_request', 365);
    expect(await apply('privacy_rights_request')).toEqual(ONE_REQUEST);
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          "UPDATE app.retention_policy SET days = 364 WHERE policy = 'privacy_rights_request'",
        ),
      ).toBe('23514');
    });
  });

  it('keeps the requests of somebody under a hold until it is lifted, and then the hold for the period', async () => {
    await closedRequest(YEARS_7);
    const id = await hold(null);
    expect(await apply('privacy_rights_request')).toEqual(NOTHING);
    await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query('UPDATE privacy.legal_hold SET lifted_by = $2 WHERE id = $1', [
        id,
        parts.member,
      ]);
      const { rows } = await client.query<{ lifted: boolean }>(
        'SELECT lifted_at = now() AS lifted FROM privacy.legal_hold WHERE id = $1',
        [id],
      );
      expect(rows).toEqual([{ lifted: true }]);
      expect(
        await outcome(client, 'UPDATE privacy.legal_hold SET lifted_by = NULL WHERE id = $1', [id]),
      ).toBe('55000');
    });
    await hold(YEARS_7);
    expect(await apply('privacy_rights_request')).toEqual({ ...NOTHING, legal_hold: 1 });
  });
});

describe('a file handed to the person', { timeout: 60_000 }, () => {
  /** A request sent from the portal, with a file added `days` ago. */
  const handed = (days: number) =>
    asMigratorIn(tenant.id, async (client) => {
      const { member, person } = parts;
      const request = await insertRow(
        client,
        'privacy.rights_request',
        requestRow(tenant, person, member, fromPortal(member)),
      );
      const file = await addFile(client, tenant, member);
      const id = await insertRow(
        client,
        'privacy.request_file',
        requestFileRow(tenant, request, file, member),
      );
      await past(
        client,
        'request_file',
        'UPDATE privacy.request_file SET created_at = now() - make_interval(days => $2) WHERE id = $1',
        [id, days],
      );
      // Closed, so the same person can have another.
      await client.query("UPDATE privacy.rights_request SET clock_state = 'closed' WHERE id = $1", [
        request,
      ]);
      return file;
    });
  const released = async (file: string) =>
    (await rowsOf(tenant, 'app.file', 'id', file))[0]?.['released_at'] !== null;

  it('goes after 90 days, and its request stays', async () => {
    const old = await handed(91);
    const fresh = await handed(89);
    expect(await apply('privacy_rights_request')).toEqual({ ...NOTHING, request_file: 1 });
    expect([await released(old), await released(fresh)]).toEqual([true, false]);
  });

  it('stays for somebody under a hold', async () => {
    await handed(91);
    await hold(null);
    expect(await apply('privacy_rights_request')).toEqual(NOTHING);
  });
});

describe("app.apply_retention('privacy_breach')", { timeout: 60_000 }, () => {
  it('deletes a breach, with its assessments and emails, once nobody has touched it for the period', async () => {
    const [assessed, emailed] = await asMigratorIn(tenant.id, async (client) => [
      await insertRow(
        client,
        'privacy.breach_assessment',
        assessmentRow(tenant, parts.breach, parts.member),
      ),
      await insertRow(
        client,
        'privacy.deadline_reminder',
        reminderRow(tenant, { breach_id: parts.breach }, parts.member),
      ),
    ]);
    // An email about something else stays until it is that old itself.
    await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'privacy.deadline_reminder',
        reminderRow(tenant, { dpia_id: parts.dpia }, parts.member),
      ),
    );
    const age = (table: string, column: string, id: string) =>
      asMigratorIn(tenant.id, (client) =>
        past(
          client,
          table,
          `UPDATE privacy.${table} SET ${column} = now() - make_interval(days => $2) WHERE id = $1`,
          [id, YEARS_7],
        ),
      );
    expect(await apply('privacy_breach')).toEqual({
      deadline_reminder: 0,
      breach_assessment: 0,
      breach: 0,
    });
    await age('deadline_reminder', 'updated_at', emailed);
    expect(await apply('privacy_breach')).toMatchObject({ deadline_reminder: 1 });
    await age('breach', 'updated_at', parts.breach);
    expect(await apply('privacy_breach')).toMatchObject({ breach_assessment: 0, breach: 0 });
    await age('breach_assessment', 'created_at', assessed);
    expect(await apply('privacy_breach')).toMatchObject({ breach_assessment: 1, breach: 1 });
  });
});

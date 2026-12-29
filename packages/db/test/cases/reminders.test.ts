// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the worker is shown so that it can remind clients of appointments
// (migration 0494, ADR 0099). Both the service and the client must have said
// yes, and the database holds that whatever the job asks for: these read the
// tables with no condition of their own.

import { beforeAll, describe, expect, it } from 'vitest';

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
import {
  AGREED,
  addCaseParts,
  caseRow,
  childRow,
  clientRow,
  serviceRow,
  type CaseParts,
} from './fixtures.ts';

const STARTS = '2027-03-04T10:00:00.123456Z';

let tenant: TestTenant;
let member: string;
let reminding: string;
let quiet: string;

interface Booked extends CaseParts {
  readonly appointment: string;
}

/** Somebody with a case and an appointment, who has agreed unless told otherwise. */
const book = (
  change: { service?: string; client?: Row; case?: Row; appointment?: Row } = {},
): Promise<Booked> =>
  asMigratorIn(tenant.id, async (client) => {
    const service = change.service ?? reminding;
    const person = await insertRow(
      client,
      'cases.client',
      clientRow(tenant, member, { ...AGREED, ...change.client }),
    );
    const parts = { member, service, client: person };
    const caseId = await insertRow(client, 'cases.case', caseRow(tenant, parts, change.case));
    const all = { ...parts, caseId };
    const appointment = await insertRow(
      client,
      'cases.appointment',
      childRow.appointment(tenant, all, { starts_at: STARTS, ...change.appointment }),
    );
    return { ...all, appointment };
  });

const reminderRow = (of: Booked, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  case_id: of.caseId,
  appointment_id: of.appointment,
  starts_at: STARTS,
  ...change,
});

/** The ids of a table the worker is shown. */
const shown = (table: 'client' | 'case' | 'appointment'): Promise<string[]> =>
  asRoleIn('app_worker', tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(`SELECT id FROM cases."${table}"`);
    return rows.map(({ id }) => id);
  });

const writes = (row: Row) =>
  asRoleIn('app_worker', tenant.id, (client) => {
    const { text, values } = insertStatement(client, 'cases.appointment_reminder', row);
    return outcome(client, text, values);
  });

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    ({ member } = await addCaseParts(client, tenant));
    reminding = await insertRow(
      client,
      'cases.service',
      serviceRow(tenant, member, { reminder_days: 2 }),
    );
    quiet = await insertRow(client, 'cases.service', serviceRow(tenant, member));
  });
}, 60_000);

describe('the worker', { timeout: 60_000 }, () => {
  it('sees a client only where they and the service have both said yes', async () => {
    const yes = await book();
    const never = await book({ client: { email_reminders: false } });
    const off = await book({ service: quiet });
    const ended = await book({
      case: { state: 'closed', opened_on: '2026-11-03', closed_on: '2026-12-01', end_reason: 'x' },
    });
    const cancelled = await book({ appointment: { state: 'cancelled' } });

    // Someone who agreed, but whose service sends none, is shown with no case to lead to them.
    expect(await shown('client')).toEqual(expect.arrayContaining([yes.client]));
    expect(await shown('client')).not.toContain(never.client);
    const cases = await shown('case');
    expect(cases).toEqual(expect.arrayContaining([yes.caseId, cancelled.caseId]));
    for (const hidden of [never, off, ended]) expect(cases).not.toContain(hidden.caseId);
    const appointments = await shown('appointment');
    expect(appointments).toContain(yes.appointment);
    for (const hidden of [never, off, ended, cancelled]) {
      expect(appointments).not.toContain(hidden.appointment);
    }
  });

  it('sees a restricted case too, and stops as soon as either says no', async () => {
    const restricted = await book({ case: { restricted: true } });
    expect(await shown('appointment')).toContain(restricted.appointment);
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE cases.client SET email_reminders = false WHERE id = $1', [
        restricted.client,
      ]),
    );
    expect(await shown('appointment')).not.toContain(restricted.appointment);
  });

  it.each([
    ['cases.client', 'given_name'],
    ['cases.client', 'phone'],
    ['cases.case', 'reference'],
    ['cases.case', 'referral_reason'],
    ['cases.service', 'name'],
    ['cases.appointment', 'place'],
    ['cases.appointment', 'note'],
    ['cases.appointment', 'kind'],
    ['cases.contact', 'body'],
  ])('cannot read %s.%s', async (table, column) => {
    const [schema, name] = table.split('.');
    expect(
      await asRoleIn('app_worker', tenant.id, (client) =>
        outcome(client, `SELECT ${column} FROM ${String(schema)}."${String(name)}" LIMIT 1`),
      ),
    ).toBe('42501');
  });

  it('writes one reminder for an appointment it sees, at its own time, and no other', async () => {
    const yes = await book();
    const never = await book({ client: { email_reminders: false } });
    expect(await writes(reminderRow(yes, { starts_at: '2027-03-05T10:00:00Z' }))).toBe('42501');
    expect(await writes(reminderRow(never))).toBe('42501');
    expect(await writes(reminderRow(yes))).toBe('ok');
  });
});

describe('an agreement to be emailed', { timeout: 60_000 }, () => {
  it('needs an address, and goes with it', async () => {
    const yes = await book();
    await asMigratorIn(tenant.id, async (client) => {
      await client.query("UPDATE cases.client SET email = '' WHERE id = $1", [yes.client]);
      const { rows } = await client.query(
        'SELECT email_reminders FROM cases.client WHERE id = $1',
        [yes.client],
      );
      expect(rows).toEqual([{ email_reminders: false }]);
      const { text, values } = insertStatement(
        client,
        'cases.client',
        clientRow(tenant, member, { email_reminders: true }),
      );
      expect(await outcome(client, text, values)).toBe('23514');
    });
  });
});

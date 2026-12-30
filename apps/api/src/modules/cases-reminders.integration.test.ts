// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reminders of appointments from the daily scan to the email, run as
// app_worker against the test database (ADR 0099): who is reminded, when,
// what the email says and what it leaves out. Every name is invented.

import { randomUUID } from 'node:crypto';

import { scanAppointments, sendReminder } from '@pixel-scientists/cases/server';
import { createDatabase, withTenant } from '@pixel-scientists/db';
import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import {
  caseRow,
  childRow,
  clientRow,
  serviceRow,
} from '../../../../packages/db/test/cases/fixtures.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest, erase } from '../../../../packages/db/test/erasure/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { addMember, type Member } from '../../test/settings-api.ts';
import { composedFor } from '../modules.ts';

vi.setConfig({ testTimeout: 60_000 });

const { host, port, database: name, password } = databaseSettings('app_worker', 2);
const worker = createDatabase<unknown>({
  host,
  port,
  database: name,
  password,
  role: 'app_worker',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

interface Email {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

const emails: Email[] = [];
/** What the mail server answers next. */
let answer: { sent: true } | { sent: false; code: 'timeout' | 'rejected' } = { sent: true };
const { jobs } = composedFor({
  mail: {
    portalOrigin: 'https://apply.example.org',
    sender: {
      send: (email) => {
        emails.push(email);
        return Promise.resolve(answer);
      },
    },
  },
});

/** Eight on Monday 1 March 2027, a while before anything here is booked for. */
const MONDAY = new Date('2027-03-01T08:15:00Z');
const THURSDAY = '2027-03-04T14:30:00Z';
const SECRETS = {
  service: 'Domestic abuse support',
  person: 'Marigold',
  place: '3 Harbour Row',
  note: 'Bring the court letter',
  kind: 'home_visit',
};

let sender: JobSender;
let tenant: TestTenant;
let admin: Member;
let service: string;
let quiet: string;

beforeAll(async () => {
  sender = await startJobSender(worker, () => undefined);
  tenant = await createTestTenant();
  admin = await addMember(tenant, 'console', 'tenant_admin');
  await switchModule(tenant, 'cases');
  await asMigratorIn(tenant.id, async (client) => {
    const by = admin.membershipId;
    service = await insertRow(
      client,
      'cases.service',
      serviceRow(tenant, by, { name: SECRETS.service, reminder_days: 2 }),
    );
    quiet = await insertRow(client, 'cases.service', serviceRow(tenant, by));
  });
}, 120_000);

beforeEach(async () => {
  emails.length = 0;
  answer = { sent: true };
  await query("UPDATE cases.appointment SET state = 'cancelled'");
  await query(
    "UPDATE cases.appointment_reminder SET status = 'skipped', outcome_code = 'not_wanted' WHERE status = 'pending'",
  );
});

afterAll(async () => {
  await stopJobSender(sender);
  await worker.destroy();
});

const query = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await asMigratorIn(tenant.id, (client) => client.query<T>(text, values))).rows;

/** Somebody who agreed, with an appointment on the Thursday unless told otherwise. */
const book = (change: { client?: Row; appointment?: Row; service?: string } = {}) =>
  asMigratorIn(tenant.id, async (client) => {
    const member = admin.membershipId;
    const person = await insertRow(
      client,
      'cases.client',
      clientRow(tenant, member, {
        given_name: SECRETS.person,
        email: `${randomUUID()}@synthetic.test`,
        email_reminders: true,
        ...change.client,
      }),
    );
    const parts = { member, service: change.service ?? service, client: person };
    const caseId = await insertRow(client, 'cases.case', caseRow(tenant, parts));
    const all = { ...parts, caseId };
    const appointment = await insertRow(
      client,
      'cases.appointment',
      childRow.appointment(tenant, all, {
        starts_at: THURSDAY,
        kind: SECRETS.kind,
        place: SECRETS.place,
        note: SECRETS.note,
        ...change.appointment,
      }),
    );
    return { ...all, appointment };
  });

/** Runs the scan as it would run at `now`, and answers the reminders it queued. */
const scan = (now: Date): Promise<string[]> =>
  withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
    const queued: string[] = [];
    await scanAppointments(trx, now, (_, id) => {
      queued.push(id);
      return Promise.resolve();
    });
    return queued;
  });

const send = (reminder: string, now: Date, on = true) =>
  withTenant(worker, trustedTenantId(tenant.id), (trx) =>
    sendReminder(trx, reminder, now, {
      on: () => Promise.resolve(on),
      send: (email) => {
        emails.push(email);
        return Promise.resolve(
          answer.sent ? 'sent' : answer.code === 'timeout' ? 'retry' : 'failed',
        );
      },
      record: () => Promise.resolve(),
    }),
  );

const day = (days: number) => new Date(MONDAY.getTime() + days * 86_400_000);

const stateOf = async (reminder: string) =>
  (
    await query<{ status: string; outcome_code: string | null }>(
      'SELECT status, outcome_code FROM cases.appointment_reminder WHERE id = $1',
      [reminder],
    )
  )[0];

/** One reminder, written by the scan two days before. */
async function due(change: Parameters<typeof book>[0] = {}) {
  const booked = await book(change);
  const [reminder] = await scan(day(1));
  if (reminder === undefined) throw new Error('The scan found nothing.');
  return { ...booked, reminder };
}

/** Runs one of the tool's own jobs as the worker would, and returns the errors it logged. */
async function run(queue: string, data: object): Promise<unknown[]> {
  const found = jobs.find((job) => job.queue.name === queue);
  if (found === undefined) throw new Error(`No job for ${queue}.`);
  const errors: unknown[] = [];
  await runJob(
    {
      db: worker,
      sender,
      logger: { error: (details: { err?: unknown }) => errors.push(details.err) },
    },
    defineHandler<unknown, z.ZodObject, 'tenant'>(found.queue, found.handler),
    {
      id: randomUUID(),
      data: { ...data, tenantId: tenant.id, requestId: randomUUID(), causingUserId: null },
    },
  ).catch((error: unknown) => errors.push(error));
  return errors;
}

describe('the daily scan', () => {
  it('reminds once, from the days the service chose until the day before', async () => {
    await book();
    expect(await scan(MONDAY)).toEqual([]);
    const [reminder, ...rest] = await scan(day(1));
    expect(rest).toEqual([]);
    expect(await send(String(reminder), day(1))).toBe('done');
    expect(await scan(day(1))).toEqual([]);
    expect(await scan(day(2))).toEqual([]);
  });

  it('reminds the day before of one booked too late for the day it chose, and never on the day', async () => {
    await book();
    expect(await scan(day(3))).toEqual([]);
    expect(await scan(day(2))).toHaveLength(1);
  });

  it('counts the days where the organisation is', async () => {
    // Half past midnight on Friday in London, which is still Thursday in UTC once the clocks change.
    await book({ appointment: { starts_at: '2027-07-01T23:30:00Z' } });
    expect(await scan(new Date('2027-06-29T07:15:00Z'))).toEqual([]);
    expect(await scan(new Date('2027-06-30T07:15:00Z'))).toHaveLength(1);
  });

  it('leaves out anyone who has not agreed, and any service that sends none', async () => {
    await book({ client: { email_reminders: false } });
    await book({ service: quiet });
    await book({ appointment: { state: 'cancelled' } });
    expect(await scan(day(1))).toEqual([]);
  });

  it('reminds again of an appointment that moves', async () => {
    const { appointment, reminder } = await due();
    await send(reminder, day(1));
    await query("UPDATE cases.appointment SET starts_at = '2027-03-05T09:00:00Z' WHERE id = $1", [
      appointment,
    ]);
    const again = await scan(day(2));
    expect(again).toHaveLength(1);
    await send(String(again[0]), day(2));
    expect(emails.map(({ text }) => /on (.*)\./.exec(text)?.[1])).toEqual([
      'Thursday 4 March 2027 at 2:30pm',
      'Friday 5 March 2027 at 9am',
    ]);
  });
});

describe('an appointment reminded of before', () => {
  const move = (appointment: string, to: string) =>
    query('UPDATE cases.appointment SET starts_at = $2 WHERE id = $1', [appointment, to]);

  it('is reminded of again when it moves and then moves back', async () => {
    const { appointment, reminder } = await due();
    await send(reminder, day(1));
    await move(appointment, '2027-03-05T09:00:00Z');
    const [moved] = await scan(day(2));
    await send(String(moved), day(2));
    await move(appointment, THURSDAY);
    expect(await scan(day(2))).toEqual([reminder]);
    await send(reminder, day(2));
    expect(emails.at(-1)?.text).toContain('Thursday 4 March 2027 at 2:30pm');
    expect(emails).toHaveLength(3);
    // That is the last they heard, so it is not sent once more.
    expect(await scan(day(2))).toEqual([]);
  });

  it('is reminded of after all when it was set aside and is booked again', async () => {
    const { appointment, reminder } = await due();
    const state = (to: string) =>
      query('UPDATE cases.appointment SET state = $2 WHERE id = $1', [appointment, to]);
    await state('cancelled');
    await send(reminder, day(1));
    expect(emails).toEqual([]);
    await state('booked');
    expect(await scan(day(2))).toEqual([reminder]);
    await send(reminder, day(2));
    expect(emails).toHaveLength(1);
  });
});

describe('the email', () => {
  it('says when, and nothing about who, what, where or which organisation', async () => {
    const { reminder } = await due({ client: { email: 'marigold@synthetic.test' } });
    await send(reminder, day(1));
    expect(emails).toEqual([
      {
        to: 'marigold@synthetic.test',
        subject: 'Appointment reminder',
        text: [
          'Hello,',
          '',
          'You have an appointment on Thursday 4 March 2027 at 2:30pm.',
          '',
          'To change it, or to stop these reminders, speak to the person you arranged it with.',
          '',
          'This email was sent automatically. Please do not reply to it.',
        ].join('\n'),
      },
    ]);
    const [{ name: organisation } = { name: '' }] = await query<{ name: string }>(
      'SELECT name FROM app.tenant WHERE id = $1',
      [tenant.id],
    );
    const { subject, text } = emails[0] ?? { subject: '', text: '' };
    for (const secret of [...Object.values(SECRETS), organisation, 'home visit']) {
      expect(`${subject} ${text}`.toLowerCase()).not.toContain(secret.toLowerCase());
    }
  });

  it.each([
    [
      'they change their mind',
      'UPDATE cases.client SET email_reminders = false WHERE id = $1',
      'client',
    ],
    ['their address is taken off', "UPDATE cases.client SET email = '' WHERE id = $1", 'client'],
    [
      'it is cancelled',
      "UPDATE cases.appointment SET state = 'cancelled' WHERE id = $1",
      'appointment',
    ],
    [
      'it moves',
      "UPDATE cases.appointment SET starts_at = starts_at + interval '1 hour' WHERE id = $1",
      'appointment',
    ],
  ] as const)('is not sent if %s after the scan', async (_, change, which) => {
    const made = await due();
    await query(change, [made[which]]);
    expect(await send(made.reminder, day(1))).toBe('done');
    expect(emails).toEqual([]);
    expect(await stateOf(made.reminder)).toEqual({ status: 'skipped', outcome_code: 'not_wanted' });
  });

  it('is not sent if the service stops them, or the tool is switched off', async () => {
    const first = await due();
    await query('UPDATE cases.service SET reminder_days = NULL WHERE id = $1', [service]);
    await send(first.reminder, day(1));
    await query('UPDATE cases.service SET reminder_days = 2 WHERE id = $1', [service]);
    await query("UPDATE cases.appointment SET state = 'cancelled'");
    const second = await due();
    await send(second.reminder, day(1), false);
    expect(emails).toEqual([]);
  });

  it('is not sent to somebody just erased from CRM', async () => {
    const person = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const { reminder } = await due({ client: { person_id: person } });
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, admin.membershipId, person),
    );
    expect(await erase(tenant, person, request)).not.toHaveProperty('code');
    await send(reminder, day(1));
    expect(emails).toEqual([]);
  });

  it('is tried again the next day if the mail server is out of reach, but never on the day', async () => {
    const { reminder } = await due();
    answer = { sent: false, code: 'timeout' };
    expect(await send(reminder, day(1))).toBe('retry');
    expect(await stateOf(reminder)).toEqual({ status: 'pending', outcome_code: null });
    expect(await scan(day(2))).toEqual([reminder]);
    expect(await scan(day(3))).toEqual([reminder]);
    emails.length = 0;
    expect(await send(reminder, day(3))).toBe('done');
    expect(emails).toEqual([]);
    expect(await stateOf(reminder)).toEqual({ status: 'failed', outcome_code: 'delivery_failed' });
  });

  it('is given up at once if the mail server refuses it', async () => {
    const { reminder } = await due();
    answer = { sent: false, code: 'rejected' };
    expect(await send(reminder, day(1))).toBe('done');
    expect(await stateOf(reminder)).toEqual({ status: 'failed', outcome_code: 'delivery_failed' });
    expect(await scan(day(2))).toEqual([]);
  });
});

describe('the jobs', () => {
  it('scan, send and record it on the case, naming nobody', async () => {
    const soon = new Date(Date.now() + 86_400_000);
    soon.setUTCHours(12, 0, 0, 0);
    const { caseId, appointment } = await book({ appointment: { starts_at: soon.toISOString() } });
    expect(await run('cases.reminder_scan', { slot: randomUUID() })).toEqual([]);
    const [reminder] = await query<{ id: string }>(
      'SELECT id FROM cases.appointment_reminder WHERE appointment_id = $1',
      [appointment],
    );
    expect(await run('cases.reminder_send', { reminderId: reminder?.id })).toEqual([]);
    expect(emails).toHaveLength(1);
    expect(await stateOf(String(reminder?.id))).toEqual({ status: 'sent', outcome_code: null });
    expect(
      await query(
        `SELECT actor_kind, actor_id, subject_party_id FROM app.audit_event
          WHERE action = 'cases.case.reminder_sent' AND entity_id = $1`,
        [caseId],
      ),
    ).toEqual([{ actor_kind: 'system', actor_id: null, subject_party_id: null }]);
    // A job the queue delivers twice sends nothing more.
    expect(await run('cases.reminder_send', { reminderId: reminder?.id })).toEqual([]);
    expect(emails).toHaveLength(1);
  });

  it('fail loudly when the mail server is out of reach, so the queue tries again', async () => {
    const soon = new Date(Date.now() + 86_400_000);
    soon.setUTCHours(12, 0, 0, 0);
    const { appointment } = await book({ appointment: { starts_at: soon.toISOString() } });
    await run('cases.reminder_scan', { slot: randomUUID() });
    const [reminder] = await query<{ id: string }>(
      'SELECT id FROM cases.appointment_reminder WHERE appointment_id = $1',
      [appointment],
    );
    answer = { sent: false, code: 'timeout' };
    expect(await run('cases.reminder_send', { reminderId: reminder?.id })).not.toEqual([]);
    expect(await stateOf(String(reminder?.id))).toEqual({ status: 'pending', outcome_code: null });
  });
});

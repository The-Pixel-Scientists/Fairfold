// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailed reminders of a bid's deadline and its reports (migration 0461), as
// app_worker in a tenant's transaction. The scan writes one row for each
// date's step, once only, for the bid's owner or, where they no longer work
// on bids, whoever runs the settings. The send says which bid or report, and
// skips one that has gone in or been given a new day since.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addBidParts,
  bidRow,
  reportRow,
  type BidParts,
} from '../../../../packages/db/test/finder/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import {
  bidReminderEmail,
  reminderStep,
  scanBidReminders,
  sendBidReminder,
  type BidReminderDependencies,
  type Colleagues,
} from './reminders.ts';

const TODAY = '2026-12-24';

let worker: ReturnType<typeof createDatabase<unknown>>;
let tenant: TestTenant;
let parts: BidParts;
let steward: string;
let colleagues: Colleagues;

const inWorker = <T>(work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(tenant.id), work);

const run = (text: string, values: unknown[]) =>
  asMigratorIn(tenant.id, (client) => client.query(text, values));

const addBid = (title: string, change: Row) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'finder.bid', bidRow(tenant, parts, { title, ...change })),
  );

const addReport = (bid: string, name: string, change: Row) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(
      client,
      'finder.bid_report',
      reportRow(tenant, { ...parts, bid }, { name, ...change }),
    ),
  );

const wonBid = (title: string) =>
  addBid(title, {
    stage_id: parts.won,
    state: 'won',
    sent_on: '2026-06-01',
    decided_on: '2026-07-01',
    awarded_minor: 500_000,
  });

beforeAll(() => {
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
});

afterAll(async () => {
  await worker.destroy();
});

beforeEach(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    parts = await addBidParts(client, tenant);
    steward = await addMember(client, tenant);
  });
  colleagues = { bidders: [parts.member], stewards: [steward] };
}, 60_000);

const reminders = async () => {
  const { rows } = await run(
    `SELECT m.id, coalesce(p.name, b.title) AS about, m.step, m.status, m.outcome_code,
            m.recipient_membership_id AS recipient
       FROM finder.reminder m
       JOIN finder.bid b ON b.id = m.bid_id
       LEFT JOIN finder.bid_report p ON p.id = m.report_id
      ORDER BY m.due_on, about, recipient`,
    [],
  );
  return rows as {
    id: string;
    about: string;
    step: string;
    status: string;
    outcome_code: string | null;
    recipient: string;
  }[];
};

const scan = (today = TODAY, who = colleagues) =>
  inWorker(async (tx) => {
    const queued: string[] = [];
    const written = await scanBidReminders(tx, { today, colleagues: who }, (_tx, id) => {
      queued.push(id);
      return Promise.resolve();
    });
    expect(queued).toHaveLength(written);
    return written;
  });

describe('reminderStep', () => {
  const usual = { remindDays: 14, remindAgainDays: 3 };

  it.each([
    ['2027-01-08', null],
    ['2027-01-07', 'first'],
    ['2026-12-28', 'first'],
    ['2026-12-27', 'again'],
    ['2026-12-24', 'again'],
    ['2026-12-23', 'late'],
    ['2026-12-17', 'late'],
    ['2026-12-16', null],
  ])('puts %s at %s', (day, step) => {
    expect(reminderStep(day, TODAY, usual)).toBe(step);
  });

  it('sends one email or none where the settings say so', () => {
    expect(reminderStep('2026-12-25', TODAY, { ...usual, remindAgainDays: null })).toBe('first');
    const none = { remindDays: null, remindAgainDays: null };
    expect(reminderStep('2026-12-25', TODAY, none)).toBeNull();
    expect(reminderStep('2026-12-23', TODAY, none)).toBeNull();
  });
});

describe('scanBidReminders', { timeout: 60_000 }, () => {
  it('writes one row for each date at its step, once', async () => {
    await addBid('Near', { deadline_on: '2027-01-05' });
    await addBid('Very near', { deadline_on: '2026-12-26' });
    await addBid('Missed', { deadline_on: '2026-12-22' });
    await addBid('Far', { deadline_on: '2027-03-01' });
    await addBid('No deadline', {});
    const won = await wonBid('Won');
    await addReport(won, 'First year report', { due_on: '2027-01-02' });
    await addReport(won, 'Sent report', { due_on: '2027-01-02', sent_on: '2026-12-01' });

    expect(await scan()).toBe(4);
    expect(
      (await reminders()).map(({ about, step, recipient }) => [about, step, recipient]),
    ).toEqual([
      ['Missed', 'late', parts.member],
      ['Very near', 'again', parts.member],
      ['First year report', 'first', parts.member],
      ['Near', 'first', parts.member],
    ]);
    expect(await scan()).toBe(0);
    // Ten days on, the later step of each is reached.
    expect(await scan('2027-01-03')).toBe(2);
  });

  it('writes a new row when a date moves', async () => {
    const bid = await addBid('Moved', { deadline_on: '2027-01-05' });
    expect(await scan()).toBe(1);
    await run('UPDATE finder.bid SET deadline_on = $2 WHERE id = $1', [bid, '2027-01-06']);
    expect(await scan()).toBe(1);
  });

  it('tells whoever runs the settings when the owner no longer works on bids', async () => {
    await addBid('Nobody’s', { deadline_on: '2027-01-05' });
    expect(await scan(TODAY, { bidders: [], stewards: [steward] })).toBe(1);
    expect((await reminders())[0]?.recipient).toBe(steward);
  });

  it('writes nothing where the organisation wants no emails', async () => {
    await run(
      `INSERT INTO finder.setting (tenant_id, remind_days, remind_again_days, created_by, updated_by)
       VALUES ($1, NULL, NULL, $2, $2)`,
      [tenant.id, steward],
    );
    await addBid('Near', { deadline_on: '2027-01-05' });
    expect(await scan()).toBe(0);
  });
});

describe('sendBidReminder', { timeout: 60_000 }, () => {
  type Sent = Parameters<BidReminderDependencies['send']>[0];
  let outbox: Sent[];
  let answer: Awaited<ReturnType<BidReminderDependencies['send']>>;

  const send = (reminderId: string, who = colleagues) =>
    inWorker((tx) =>
      sendBidReminder({
        recipient: () => Promise.resolve({ email: 'sam@example.org', givenName: 'Sam' }),
        colleagues: () => Promise.resolve(who),
        bidLink: (_tx, id) =>
          Promise.resolve(`https://console.example.org/x/bid-manager/bids/${id}`),
        send: (email) => {
          outbox.push(email);
          return Promise.resolve(answer);
        },
        transient: (code) => code === 'timeout',
      })(tx, { reminderId, requestId: 'req_test' }),
    );
  /** The row about one bid or report. */
  const about = async (name: string) => {
    const row = (await reminders()).find((each) => each.about === name);
    if (row === undefined) throw new Error(`No reminder about ${name}.`);
    return row;
  };

  beforeEach(() => {
    outbox = [];
    answer = { sent: true };
  });

  it('emails the owner once, naming the bid and linking to it', async () => {
    const bid = await addBid('Laptops for learners', { deadline_on: '2027-01-05' });
    await scan();
    const { id } = await about('Laptops for learners');
    expect(await send(id)).toBe('done');
    expect(await send(id)).toBe('done');
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      to: 'sam@example.org',
      subject: 'Laptops for learners is due on 5 January 2027',
    });
    expect(outbox[0]?.text).toContain(`/bid-manager/bids/${bid}`);
    expect(await about('Laptops for learners')).toMatchObject({
      status: 'sent',
      outcome_code: null,
    });
  });

  it('sends nothing about a bid that has gone in, moved, or changed hands', async () => {
    const other = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
    const changes: [string, unknown[], string][] = [
      [`stage_id = $2, state = 'sent', sent_on = '2026-12-24'`, [parts.sent], 'done'],
      ['deadline_on = $2', ['2027-01-06'], 'date_moved'],
      ['owner_id = $2', [other], 'no_recipient'],
    ];
    for (const [set, values, code] of changes) {
      const bid = await addBid(code, { deadline_on: '2027-01-05' });
      await scan();
      await run(`UPDATE finder.bid SET ${set} WHERE id = $1`, [bid, ...values]);
      const { id } = await about(code);
      expect(await send(id, { ...colleagues, bidders: [parts.member, other] })).toBe('done');
      expect(await about(code)).toMatchObject({ status: 'skipped', outcome_code: code });
    }
    expect(outbox).toEqual([]);
  });

  it('goes with a report somebody takes off the bid', async () => {
    const report = await addReport(await wonBid('Won'), 'Final report', { due_on: '2027-01-02' });
    await scan();
    expect(await reminders()).toHaveLength(1);
    await run('DELETE FROM finder.bid_report WHERE id = $1', [report]);
    expect(await reminders()).toEqual([]);
  });

  it('tries again when the mail server cannot be reached, and stops when it refuses', async () => {
    await addBid('Near', { deadline_on: '2027-01-05' });
    await scan();
    const { id } = await about('Near');
    answer = { sent: false, code: 'timeout' };
    expect(await send(id)).toBe('retry');
    answer = { sent: false, code: 'rejected' };
    expect(await send(id)).toBe('done');
    expect(await about('Near')).toMatchObject({
      status: 'failed',
      outcome_code: 'delivery_failed',
    });
  });
});

describe('bidReminderEmail', () => {
  const email = {
    title: 'Laptops for learners',
    funder: 'Loomsby Mill Trust',
    report: null,
    dueOn: '2027-01-05',
    late: false,
    ownerGone: false,
    formats: 'en-GB',
    givenName: null,
    link: null,
  } as const;

  it('says what is due, with whom and when', () => {
    expect(bidReminderEmail(email).text).toContain(
      'The deadline for Laptops for learners, your bid to Loomsby Mill Trust, is 5 January 2027.',
    );
    const report = bidReminderEmail({ ...email, report: 'Final report', late: true });
    expect(report.subject).toBe('Final report was due on 5 January 2027');
    expect(report.text).toContain('and it is not marked as sent');
  });

  it('asks for a new owner where the owner has gone', () => {
    expect(bidReminderEmail({ ...email, ownerGone: true }).text).toContain('Give it a new owner');
  });
});

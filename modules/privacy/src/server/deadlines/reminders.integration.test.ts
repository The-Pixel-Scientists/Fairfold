// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails about a breach's 72 hours and about reviews (migration 0469) against
// the test database. Recording a breach writes a row, as app_api, for every
// other member who may manage breaches. The rest runs as app_worker, as the
// worker does: the scan reminds once of what is close or past and of nothing
// that has been dealt with, and the send sends a date and a link, never what
// happened or whose records are held.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import {
  assessmentRow,
  breachRow,
  dpiaRow,
  HOLD_DETAILS,
  holdRow,
} from '../../../../../packages/db/test/privacy/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../../../packages/db/test/tenants.ts';
import type { Tx } from '../context.ts';
import {
  addFixture,
  as,
  closeDatabase,
  deps,
  openDatabase,
  type Fixture,
} from '../harness.integration.test.ts';
import { privacyHandlers } from '../index.ts';
import { scanDeadlineReminders, sendDeadlineReminder } from './reminders.ts';

const NOW = new Date('2026-12-21T07:45:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const DESCRIPTION = 'Synthetic list of names sent to the wrong address';

let worker: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  openDatabase();
  const settings = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await closeDatabase();
});

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);

const scan = (fixture: Fixture, now = NOW, recipients: readonly string[] = [fixture.member]) =>
  inWorker(fixture, async (tx) => {
    const queued: string[] = [];
    await scanDeadlineReminders(
      tx,
      {
        now,
        timeZone: 'Europe/London',
        recipients: { breach: recipients, dpia: recipients, hold: recipients },
      },
      (_tx, id) => {
        queued.push(id);
        return Promise.resolve();
      },
    );
    return queued;
  });

const rowsOf = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{
      id: string;
      about: string;
      kind: string;
      due_on: string;
      recipient_membership_id: string;
      status: string;
      outcome_code: string | null;
    }>(
      `SELECT id, coalesce(breach_id, dpia_id, hold_id) AS about, kind, due_on::text,
              recipient_membership_id, status, outcome_code
         FROM privacy.deadline_reminder ORDER BY kind, due_on, about`,
    );
    return rows;
  });

const add = (fixture: Fixture, table: string, row: Record<string, unknown>) =>
  asMigratorIn(fixture.tenant.id, (client) => insertRow(client, table, row));

const signedOff = (fixture: Fixture, reviewOn: string, title: string) =>
  add(
    fixture,
    'privacy.dpia',
    dpiaRow(fixture.tenant, fixture.member, {
      title,
      status: 'signed_off',
      signed_off_by: fixture.member,
      signed_off_at: '2026-01-05T09:00:00Z',
      review_on: reviewOn,
    }),
  );

const breach = (fixture: Fixture, hours: number, change: Record<string, unknown> = {}) =>
  add(
    fixture,
    'privacy.breach',
    breachRow(fixture.tenant, fixture.member, {
      became_aware_at: hoursAgo(hours),
      discovered_at: hoursAgo(hours),
      description: DESCRIPTION,
      ...change,
    }),
  );

/** As many more breaches as `id`'s, for a scan with a great deal to look at. */
const copies = (fixture: Fixture, id: string, count: number) =>
  asMigratorIn(fixture.tenant.id, (client) =>
    client.query(
      `INSERT INTO privacy.breach
       SELECT (jsonb_populate_record(b, jsonb_build_object('id', gen_random_uuid()))).*
         FROM privacy.breach b, generate_series(1, $2) WHERE b.id = $1`,
      [id, count],
    ),
  );

const assess = (fixture: Fixture, id: string, notifyIco: boolean) =>
  add(
    fixture,
    'privacy.breach_assessment',
    assessmentRow(fixture.tenant, id, fixture.member, {
      risk_level: notifyIco ? 'risk' : 'unlikely',
      notify_ico: notifyIco,
    }),
  );

/** The send, with what it emailed. `may` says who may still manage the record. */
function sending(may: (membershipId: string) => boolean = () => true) {
  const sent: { to: string; subject: string; text: string }[] = [];
  const send = sendDeadlineReminder({
    recipient: (_tx, membershipId) =>
      Promise.resolve(
        may(membershipId) ? { email: `${membershipId}@example.org`, givenName: 'Ada' } : null,
      ),
    link: (_tx, subject, id) =>
      Promise.resolve(`https://console.example.org/funder/privacy?view=${subject}&id=${id}`),
    timeZone: () => Promise.resolve('Europe/London'),
    regulator: () => Promise.resolve('ICO'),
    now: () => NOW,
    send: (email) => {
      sent.push(email);
      return Promise.resolve({ sent: true });
    },
    transient: () => false,
  });
  const run = (fixture: Fixture, reminderId: string) =>
    inWorker(fixture, (tx) => send(tx, { reminderId, requestId: randomUUID() }));
  return { sent, run };
}

describe('recording a breach', { timeout: 60_000 }, () => {
  it('tells everybody else who may manage breaches, once each', async () => {
    const queued: string[] = [];
    const handlers = privacyHandlers({
      ...deps,
      now: () => NOW,
      breachManagers: () => Promise.resolve([a.member, a.second]),
      queueDeadlineReminder: (_tx, _context, id) => {
        queued.push(id);
        return Promise.resolve();
      },
    });
    const { result, events } = await as(a, a.member, (tx, context) =>
      handlers.createBreach({
        tx,
        context,
        input: {
          body: {
            becameAwareAt: hoursAgo(2),
            discoveredAt: hoursAgo(3),
            description: DESCRIPTION,
            dataCategories: ['contact'],
            approximateSubjects: null,
            approximateRecords: null,
            likelyConsequences: '',
            measuresTaken: '',
          } as never,
        },
      }),
    );
    const rows = await rowsOf(a);
    expect(rows.map(({ id }) => id)).toEqual(queued);
    expect(rows).toMatchObject([
      {
        about: result.id,
        kind: 'recorded',
        due_on: '2026-12-24',
        recipient_membership_id: a.second,
        status: 'pending',
      },
    ]);
    expect(events).toHaveLength(1);

    const { sent, run } = sending();
    expect(await run(a, queued[0] ?? '')).toBe('done');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(`${a.second}@example.org`);
    expect(sent[0]?.text).toContain('by 5:45am on Thursday 24 December 2026');
    expect(sent[0]?.text).toContain(`view=breach&id=${result.id}`);
    expect(JSON.stringify(sent)).not.toContain(DESCRIPTION);
    // Done already, or no such email.
    expect(await run(a, queued[0] ?? '')).toBe('done');
    expect(await run(a, randomUUID())).toBe('missing');
    expect(sent).toHaveLength(1);
  });
});

describe('scanDeadlineReminders', { timeout: 60_000 }, () => {
  it('reminds of what is close or past, once, and of nothing dealt with', async () => {
    const close = await breach(b, 40);
    const late = await breach(b, 80);
    await assess(b, late, true);
    await breach(b, 10);
    await breach(b, 90, {
      ico_notified_at: hoursAgo(20),
      ico_reference: 'IC-1',
      ico_recorded_by: b.member,
      ico_recorded_at: hoursAgo(20),
    });
    const noNeed = await breach(b, 50);
    await assess(b, noNeed, true);
    await assess(b, noNeed, false);

    const dueDpia = await signedOff(b, '2027-01-04', 'Synthetic scoring');
    const lateDpia = await signedOff(b, '2026-12-20', 'Synthetic late one');
    await signedOff(b, '2027-01-05', 'Synthetic later one');
    await add(b, 'privacy.dpia', dpiaRow(b.tenant, b.member));

    const holdOn = (reviewOn: string, change: Record<string, unknown> = {}) =>
      add(
        b,
        'privacy.legal_hold',
        holdRow(b.tenant, b.person, b.member, { review_on: reviewOn, ...change }),
      );
    const dueHold = await holdOn('2026-12-28');
    await holdOn('2026-12-29', { reason: 'investigation' });

    const queued = await scan(b);
    const rows = await rowsOf(b);
    expect(rows.map(({ id }) => id).sort()).toEqual([...queued].sort());
    expect(rows.map(({ about, kind, due_on }) => `${about} ${kind} ${due_on}`).sort()).toEqual(
      [
        `${close} due_soon 2026-12-22`,
        `${late} overdue 2026-12-20`,
        `${dueDpia} due_soon 2027-01-04`,
        `${lateDpia} overdue 2026-12-20`,
        `${dueHold} due_soon 2026-12-28`,
      ].sort(),
    );
    // The next look adds nothing, and nobody is told where nobody may be.
    expect(await scan(b)).toEqual([]);
    expect(await scan(a, NOW, [])).toEqual([]);
  });

  it('still reaches a new breach behind more old ones than one morning takes', async () => {
    const c = await addFixture();
    await copies(c, await breach(c, 100), 1_000);
    expect(await scan(c)).toHaveLength(1_000);
    const newest = await breach(c, 40);
    expect(await scan(c)).toHaveLength(2);
    expect((await rowsOf(c)).find(({ about }) => about === newest)?.kind).toBe('due_soon');
  });

  it('sends a date and a link, and skips what has been dealt with since', async () => {
    const rows = await rowsOf(b);
    const row = (kind: string, table: string) =>
      asMigratorIn(b.tenant.id, async (client) => {
        const { rows: found } = await client.query<{ id: string }>(
          `SELECT id FROM privacy.deadline_reminder WHERE kind = $1 AND ${table} IS NOT NULL`,
          [kind],
        );
        return found[0]?.id ?? '';
      });
    const [closeBreach, lateBreach, dueDpia, lateDpia, dueHold] = [
      await row('due_soon', 'breach_id'),
      await row('overdue', 'breach_id'),
      await row('due_soon', 'dpia_id'),
      await row('overdue', 'dpia_id'),
      await row('due_soon', 'hold_id'),
    ];
    const about = (id: string) => rows.find((item) => item.id === id)?.about ?? '';
    // Since the scan one breach has been found to need no telling, and one review has moved.
    await assess(b, about(closeBreach), false);
    await asMigratorIn(b.tenant.id, async (client) => {
      const id = about(dueDpia);
      await client.query(
        `UPDATE privacy.dpia SET status = 'draft', signed_off_by = NULL, signed_off_at = NULL,
                review_on = NULL WHERE id = $1`,
        [id],
      );
      await client.query(
        `UPDATE privacy.dpia SET status = 'signed_off', signed_off_by = $2, signed_off_at = now(),
                review_on = '2027-02-01' WHERE id = $1`,
        [id, b.member],
      );
    });
    const { sent, run } = sending();
    for (const id of [closeBreach, lateBreach, dueDpia, lateDpia, dueHold]) {
      expect(await run(b, id)).toBe('done');
    }
    const after = new Map((await rowsOf(b)).map((item) => [item.id, item]));
    expect(
      [closeBreach, lateBreach, dueDpia, lateDpia, dueHold].map((id) => [
        after.get(id)?.status,
        after.get(id)?.outcome_code,
      ]),
    ).toEqual([
      ['skipped', 'done'],
      ['sent', null],
      ['skipped', 'date_moved'],
      ['sent', null],
      ['sent', null],
    ]);
    expect(sent.map(({ subject }) => subject)).toEqual([
      'Data breach: the 72 hours have passed',
      'Impact assessment review overdue since Sunday 20 December 2026',
      'Legal hold due for review on Monday 28 December 2026',
    ]);
    const words = JSON.stringify(sent);
    expect(words).toContain('Synthetic late one');
    for (const secret of [DESCRIPTION, HOLD_DETAILS, b.person]) {
      expect(words).not.toContain(secret);
    }
  });

  it('reminds of the new day once a review has moved', async () => {
    const queued = await scan(b, new Date('2027-01-20T07:45:00Z'));
    const rows = (await rowsOf(b)).filter(({ id }) => queued.includes(id));
    expect(rows.map(({ kind, due_on }) => [kind, due_on])).toEqual(
      expect.arrayContaining([['due_soon', '2027-02-01']]),
    );
  });

  it('sends nothing to somebody who may no longer manage the record, or once a hold is lifted', async () => {
    const pending = (await rowsOf(b)).filter(({ status }) => status === 'pending');
    await asMigratorIn(b.tenant.id, (client) =>
      client.query('UPDATE privacy.legal_hold SET lifted_by = $1, lifted_at = now()', [b.member]),
    );
    const { sent, run } = sending(() => false);
    for (const { id } of pending) expect(await run(b, id)).toBe('done');
    const outcomes = (await rowsOf(b))
      .filter(({ id }) => pending.some((row) => row.id === id))
      .map(({ outcome_code }) => outcome_code);
    expect(new Set(outcomes)).toEqual(new Set(['no_recipient', 'done']));
    expect(sent).toEqual([]);
  });
});

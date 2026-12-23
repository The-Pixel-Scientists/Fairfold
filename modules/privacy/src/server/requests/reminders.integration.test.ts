// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailed reminders of a rights request's due date (migration 0390) against
// the test database, as app_worker in a tenant's transaction, which is how
// the worker runs them. The scan writes one row for each member and each
// open request due within a week or late, and nothing for one due later, a
// closed or paused one, or another tenant's; a second scan writes nothing.
// The send emails the member a link under the funder's slug and never the
// person's name or what they asked, and skips a row whose request has since
// been given a new date.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import { addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import { requestRow, SUMMARY } from '../../../../../packages/db/test/privacy/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import type { Tx } from '../context.ts';
import {
  reminderKind,
  requestReminderEmail,
  scanRequestReminders,
  sendRequestReminder,
} from './reminders.ts';

const TODAY = '2026-12-21';
const NAME = 'Synthetic Remindee';

interface Fixture {
  readonly tenant: TestTenant;
  readonly members: readonly [string, string];
  readonly dueSoon: string;
  readonly overdue: string;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const first = await addMember(client, tenant, ['tenant_admin']);
    const second = await addMember(client, tenant, ['tenant_admin']);
    const person = await addPerson(client, tenant, { given_name: NAME });
    const request = (change: Record<string, unknown>) =>
      insertRow(
        client,
        'privacy.rights_request',
        requestRow(tenant, person, first, {
          received_at: '2026-11-20T10:00:00Z',
          received_on: '2026-11-20',
          ...change,
        }),
      );
    const dueSoon = await request({ due_on: '2026-12-24' });
    const overdue = await request({ kind: 'erasure', due_on: '2026-12-19' });
    await request({ due_on: '2027-01-20' });
    await request({ due_on: '2026-12-18', clock_state: 'closed' });
    await request({ due_on: null, clock_state: 'paused' });
    return { tenant, members: [first, second], dueSoon, overdue };
  });
}

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);

const rowsOf = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{
      id: string;
      request_id: string;
      kind: string;
      due_on: string;
      recipient_membership_id: string;
      status: string;
      outcome_code: string | null;
    }>(
      `SELECT id, request_id, kind, due_on::text, recipient_membership_id, status, outcome_code
         FROM privacy.request_reminder ORDER BY kind, recipient_membership_id`,
    );
    return rows;
  });

beforeAll(async () => {
  const asWorker = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: asWorker.host,
    port: asWorker.port,
    database: asWorker.database,
    password: asWorker.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 120_000);

afterAll(async () => {
  await worker.destroy();
});

describe('reminderKind', () => {
  it('reminds a week ahead, on the day and once it is late', () => {
    expect(reminderKind(TODAY, '2026-12-29')).toBeNull();
    expect(reminderKind(TODAY, '2026-12-28')).toBe('due_soon');
    expect(reminderKind(TODAY, TODAY)).toBe('due_soon');
    expect(reminderKind(TODAY, '2026-12-20')).toBe('overdue');
  });
});

describe('requestReminderEmail', () => {
  it('names the kind of request and its day, and links to it', () => {
    const email = requestReminderEmail({
      kind: 'overdue',
      requestKind: 'erasure',
      dueOn: '2026-12-19',
      givenName: 'Ada',
      link: 'https://console.example.org/funder/privacy?view=request&id=1',
    });
    expect(email.subject).toBe('Rights request overdue since Saturday 19 December 2026');
    expect(email.text).toContain('An erasure request was due on Saturday 19 December 2026');
    expect(email.text).toContain('Open it here: https://console.example.org/funder/privacy');
    const soon = requestReminderEmail({
      kind: 'due_soon',
      requestKind: 'access',
      dueOn: '2026-12-24',
      givenName: null,
      link: null,
    });
    expect(soon.text).toContain('Hello there,');
    expect(soon.text).toContain('A subject access request is due on Thursday 24 December 2026.');
    expect(soon.text).toContain('Sign in to Fairfold and open it from Data Protection');
  });
});

describe('scanRequestReminders', { timeout: 60_000 }, () => {
  it('writes a row for each member and each open request due within a week or late, once', async () => {
    const queued: string[] = [];
    const written = await inWorker(a, (tx) =>
      scanRequestReminders(tx, { today: TODAY, recipients: a.members }, (_tx, id) => {
        queued.push(id);
        return Promise.resolve();
      }),
    );
    expect(written).toBe(4);
    const rows = await rowsOf(a);
    expect(rows.map((row) => row.id).sort()).toEqual([...queued].sort());
    expect(rows.map(({ request_id, kind, due_on }) => [request_id, kind, due_on])).toEqual([
      [a.dueSoon, 'due_soon', '2026-12-24'],
      [a.dueSoon, 'due_soon', '2026-12-24'],
      [a.overdue, 'overdue', '2026-12-19'],
      [a.overdue, 'overdue', '2026-12-19'],
    ]);
    expect(new Set(rows.map((row) => row.recipient_membership_id))).toEqual(new Set(a.members));
    expect(rows.every((row) => row.status === 'pending')).toBe(true);

    // The next morning's scan writes nothing new, and B's requests are B's.
    expect(
      await inWorker(a, (tx) =>
        scanRequestReminders(tx, { today: TODAY, recipients: a.members }, () => Promise.resolve()),
      ),
    ).toBe(0);
    expect(await rowsOf(b)).toEqual([]);
  });

  it('writes nothing where no member may manage requests', async () => {
    expect(
      await inWorker(b, (tx) =>
        scanRequestReminders(tx, { today: TODAY, recipients: [] }, () => Promise.resolve()),
      ),
    ).toBe(0);
  });
});

describe('sendRequestReminder', { timeout: 60_000 }, () => {
  it('emails the members who may still manage requests a link, and nothing about the person', async () => {
    const [first] = a.members;
    const sent: { to: string; subject: string; text: string }[] = [];
    const send = sendRequestReminder({
      sender: () => Promise.reject(new Error('No request here came from the portal.')),
      recipient: (_tx, membershipId) =>
        Promise.resolve(
          membershipId === first ? { email: 'dpo@example.org', givenName: 'Ada' } : null,
        ),
      requestLink: (_tx, requestId) =>
        Promise.resolve(
          `https://console.example.org/${a.tenant.slug}/privacy?view=request&id=${requestId}`,
        ),
      send: (email) => {
        sent.push(email);
        return Promise.resolve({ sent: true });
      },
      transient: () => false,
    });

    // The due-soon request is given a new date before its emails go.
    await asMigratorIn(a.tenant.id, (client) =>
      client.query("UPDATE privacy.rights_request SET due_on = '2027-01-04' WHERE id = $1", [
        a.dueSoon,
      ]),
    );
    const rows = await rowsOf(a);
    const outcomes = await inWorker(a, async (tx) => {
      const out: string[] = [];
      for (const row of rows)
        out.push(await send(tx, { reminderId: row.id, requestId: randomUUID() }));
      return out;
    });
    expect(outcomes).toEqual(['done', 'done', 'done', 'done']);

    const after = await rowsOf(a);
    expect(
      after.map(({ kind, recipient_membership_id, status, outcome_code }) => ({
        kind,
        first: recipient_membership_id === first,
        status,
        outcome_code,
      })),
    ).toEqual(
      expect.arrayContaining([
        { kind: 'due_soon', first: true, status: 'skipped', outcome_code: 'date_moved' },
        { kind: 'due_soon', first: false, status: 'skipped', outcome_code: 'date_moved' },
        { kind: 'overdue', first: true, status: 'sent', outcome_code: null },
        { kind: 'overdue', first: false, status: 'skipped', outcome_code: 'no_recipient' },
      ]),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('dpo@example.org');
    expect(sent[0]?.text).toContain(
      `https://console.example.org/${a.tenant.slug}/privacy?view=request&id=${a.overdue}`,
    );
    expect(sent[0]?.text).not.toContain(NAME);
    expect(sent[0]?.text).not.toContain(SUMMARY);

    // A finished row sends nothing more; an unknown one is missing.
    const sentRow = after.find((row) => row.status === 'sent');
    expect(
      await inWorker(a, (tx) =>
        send(tx, { reminderId: sentRow?.id ?? '', requestId: randomUUID() }),
      ),
    ).toBe('done');
    expect(sent).toHaveLength(1);
    expect(
      await inWorker(a, (tx) => send(tx, { reminderId: randomUUID(), requestId: randomUUID() })),
    ).toBe('missing');
  });

  it('tells staff that one arrived, and the person that there is news, in words that say nothing of it', async () => {
    const [manager, asker] = b.members;
    const { request, person } = await asMigratorIn(b.tenant.id, async (client) => {
      const about = await addPerson(client, b.tenant, { given_name: NAME });
      const id = await insertRow(
        client,
        'privacy.rights_request',
        requestRow(b.tenant, about, asker, {
          channel: 'portal',
          sent_by: asker,
          due_on: '2027-01-20',
        }),
      );
      for (const [kind, recipient] of [
        ['received', manager],
        ['message', manager],
        ['message', asker],
      ]) {
        await insertRow(client, 'privacy.request_reminder', {
          tenant_id: b.tenant.id,
          request_id: id,
          kind,
          due_on: TODAY,
          recipient_membership_id: recipient,
        });
      }
      return { request: id, person: about };
    });
    const sent: { to: string; subject: string; text: string }[] = [];
    const send = sendRequestReminder({
      sender: (_tx, membershipId, requestId) =>
        Promise.resolve(
          membershipId === asker
            ? {
                email: 'asker@example.org',
                givenName: 'Sam',
                funder: 'Brightwater Trust',
                link: `https://portal.example.org/${b.tenant.slug}/your-data/${requestId}`,
              }
            : null,
        ),
      recipient: () => Promise.resolve({ email: 'dpo@example.org', givenName: 'Ada' }),
      requestLink: () => Promise.resolve(null),
      send: (email) => {
        sent.push(email);
        return Promise.resolve({ sent: true });
      },
      transient: () => false,
    });
    for (const row of (await rowsOf(b)).filter(({ request_id }) => request_id === request)) {
      expect(
        await inWorker(b, (tx) => send(tx, { reminderId: row.id, requestId: randomUUID() })),
      ).toBe('done');
    }
    expect(sent.map(({ to, subject }) => `${to}: ${subject}`).sort()).toEqual([
      'asker@example.org: Your request to Brightwater Trust about your data',
      'dpo@example.org: New rights request from the portal',
      'dpo@example.org: News on a rights request',
    ]);
    const words = sent.map(({ text }) => text).join('\n');
    expect(words).toContain('It is due on Wednesday 20 January 2027.');
    expect(words).toContain(`https://portal.example.org/${b.tenant.slug}/your-data/${request}`);
    for (const secret of [NAME, SUMMARY, person]) expect(words).not.toContain(secret);
  });
});

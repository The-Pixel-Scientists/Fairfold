// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailed reminders of a document running out (migration 0553), as
// app_worker in a tenant's transaction. The scan writes one row for each
// member and each document in use that is inside its kind's reminder or past
// its day, and once only. The send says which document and links to it, and
// skips one that has been replaced or given a new day since.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addCleanFile,
  documentRow,
  kindRow,
  versionRow,
} from '../../../../packages/db/test/passport/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import {
  documentReminderEmail,
  scanDocumentReminders,
  sendDocumentReminder,
  type DocumentReminderDependencies,
} from './reminders.ts';

const TODAY = '2026-12-21';

let worker: ReturnType<typeof createDatabase<unknown>>;
let tenant: TestTenant;
let members: string[];
let soon: string;
let past: string;
/** Adds a version to a document, as migrator. */
let addVersion: (document: string, number: number, expiresOn: string | null) => Promise<string>;

const inWorker = <T>(work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(tenant.id), work);

beforeAll(async () => {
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
  tenant = await createTestTenant();
  members = await asMigratorIn(tenant.id, async (client) => [
    await addMember(client, tenant),
    await addMember(client, tenant),
  ]);
  const by = members[0] ?? '';
  addVersion = (document, number, expiresOn) =>
    asMigratorIn(tenant.id, async (client) =>
      insertRow(
        client,
        'passport.document_version',
        versionRow(tenant, by, document, await addCleanFile(client, tenant, by), {
          number,
          expires_on: expiresOn,
        }),
      ),
    );
  const [kind, early] = await asMigratorIn(tenant.id, async (client) => [
    await insertRow(client, 'passport.document_kind', kindRow(tenant, by, { remind_days: 30 })),
    await insertRow(client, 'passport.document_kind', kindRow(tenant, by, { remind_days: 90 })),
  ]);
  const add = async (of: string | undefined, title: string, day: string | null, change = {}) => {
    const document = await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'passport.document',
        documentRow(tenant, by, of ?? '', { title, ...change }),
      ),
    );
    await addVersion(document, 1, day);
    return document;
  };
  soon = await add(kind, 'Safeguarding policy', '2027-01-20');
  past = await add(kind, 'Insurance certificate', '2026-12-01');
  await add(kind, 'Later than its reminder', '2027-01-21');
  await add(kind, 'No last day', null);
  await add(kind, 'Put away', '2026-12-01', { archived_at: new Date() });
  await add(early, 'Reminded early', '2027-03-20');
  // Only the newest version counts.
  await addVersion(await add(kind, 'Replaced', '2026-12-01'), 2, '2028-01-01');
}, 120_000);

afterAll(async () => {
  await worker.destroy();
});

const reminders = () =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{
      id: string;
      title: string;
      kind: string;
      status: string;
      outcome_code: string | null;
      recipient: string;
    }>(
      `SELECT m.id, d.title, m.kind, m.status, m.outcome_code,
              m.recipient_membership_id AS recipient
         FROM passport.document_reminder m
         JOIN passport.document_version v ON v.id = m.version_id
         JOIN passport.document d ON d.id = v.document_id
        ORDER BY m.expires_on, d.title, recipient`,
    );
    return rows;
  });

const scan = (recipients: readonly string[]) =>
  inWorker(async (tx) => {
    const queued: string[] = [];
    const written = await scanDocumentReminders(tx, { today: TODAY, recipients }, (_tx, id) => {
      queued.push(id);
      return Promise.resolve();
    });
    expect(queued).toHaveLength(written);
    return written;
  });

describe('scanDocumentReminders', { timeout: 60_000 }, () => {
  it('writes a row for each member and each document that is due one, once', async () => {
    expect(await scan([])).toBe(0);
    expect(await scan(members)).toBe(6);
    const first = (await reminders()).filter(({ recipient }) => recipient === members[0]);
    expect(first.map(({ title, kind }) => [title, kind])).toEqual([
      ['Insurance certificate', 'run_out'],
      ['Safeguarding policy', 'running_out'],
      ['Reminded early', 'running_out'],
    ]);
    expect(await scan(members)).toBe(0);
  });
});

describe('sendDocumentReminder', { timeout: 60_000 }, () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const deps = (change: Partial<DocumentReminderDependencies> = {}) =>
    sendDocumentReminder({
      recipient: () => Promise.resolve({ email: 'office@example.org', givenName: 'Ada' }),
      documentLink: (_tx, id) => Promise.resolve(`https://console.example.org/x?id=${id}`),
      send: (email) => {
        sent.push(email);
        return Promise.resolve({ sent: true });
      },
      transient: (code) => code === 'timeout',
      ...change,
    });
  const rowFor = async (title: string, member: string | undefined) =>
    (await reminders()).find((row) => row.title === title && row.recipient === member)?.id ?? '';
  const attempt = (reminderId: string, change?: Partial<DocumentReminderDependencies>) =>
    inWorker((tx) => deps(change)(tx, { reminderId, requestId: 'test' }));
  const settled = async (id: string) => {
    const row = (await reminders()).find((found) => found.id === id);
    return [row?.status, row?.outcome_code];
  };

  it('emails the document, its day and a link, once', async () => {
    const id = await rowFor('Insurance certificate', members[0]);
    expect(
      await attempt(id, { send: () => Promise.resolve({ sent: false, code: 'timeout' }) }),
    ).toBe('retry');
    expect(await settled(id)).toEqual(['pending', null]);
    expect(await attempt(id)).toBe('done');
    expect(await attempt(id)).toBe('done');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'office@example.org',
      subject: 'Insurance certificate ran out on 1 December 2026',
    });
    expect(sent[0]?.text).toContain(`https://console.example.org/x?id=${past}`);
    expect(await settled(id)).toEqual(['sent', null]);
  });

  it('records why nothing went when there is nobody to send to, or the server refuses it', async () => {
    const gone = await rowFor('Insurance certificate', members[1]);
    await attempt(gone, { recipient: () => Promise.resolve(null) });
    expect(await settled(gone)).toEqual(['skipped', 'no_recipient']);
    const refused = await rowFor('Reminded early', members[0]);
    await attempt(refused, { send: () => Promise.resolve({ sent: false, code: 'rejected' }) });
    expect(await settled(refused)).toEqual(['failed', 'delivery_failed']);
  });

  it('skips a document given a new day or a new version since', async () => {
    const [first, second] = [
      await rowFor('Safeguarding policy', members[0]),
      await rowFor('Safeguarding policy', members[1]),
    ];
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE passport.document_version SET expires_on = $2 WHERE document_id = $1', [
        soon,
        '2027-06-01',
      ]),
    );
    await attempt(first);
    expect(await settled(first)).toEqual(['skipped', 'date_moved']);
    await addVersion(soon, 2, null);
    await attempt(second);
    expect(await settled(second)).toEqual(['skipped', 'replaced']);
    expect(sent).toHaveLength(1);
  });

  it('greets nobody by name it does not have, and says where to go without a link', () => {
    const email = documentReminderEmail({
      kind: 'running_out',
      title: 'Safeguarding policy',
      expiresOn: '2027-01-20',
      givenName: null,
      formats: 'en-GB',
      link: null,
    });
    expect(email.subject).toBe('Safeguarding policy runs out on 20 January 2027');
    expect(email.text).toContain('Hello there,');
    expect(email.text).toContain('open it from Organisation Profile');
  });

  it("writes the day in the organisation's own way", () => {
    const email = documentReminderEmail({
      kind: 'run_out',
      title: 'Safeguarding policy',
      expiresOn: '2027-01-20',
      givenName: 'Ada',
      formats: 'en-US',
      link: null,
    });
    expect(email.subject).toBe('Safeguarding policy ran out on January 20, 2027');
  });
});

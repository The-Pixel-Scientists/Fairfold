// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every tool's own scheduled scan, run as app_worker for an organisation
// with every tool on. A scan that reads something only app_api may read
// passes its module's tests, and then fails every night where nobody looks.

import { randomUUID } from 'node:crypto';

import { switchableModuleIds } from '@pixel-scientists/domain/platform';
import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addBidParts, bidRow } from '../../../../packages/db/test/finder/fixtures.ts';
import {
  addCleanFile,
  documentRow,
  kindRow,
  versionRow,
} from '../../../../packages/db/test/passport/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import { breachRow } from '../../../../packages/db/test/privacy/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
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

/** A scan's payload is the slot its fan-out gave it, and nothing else. */
const slot = () => ({ slot: randomUUID() });
/** What the jobs emailed, as they write it. */
const emails: { subject: string; text: string }[] = [];
const { jobs } = composedFor({
  mail: {
    portalOrigin: 'https://apply.example.org',
    sender: {
      send: (email) => {
        emails.push(email);
        return Promise.resolve({ sent: true });
      },
    },
  },
});
const scans = jobs.filter(({ queue }) => queue.data.safeParse(slot()).success);

let sender: JobSender;
let tenant: TestTenant;
let admin: Member;

beforeAll(async () => {
  sender = await startJobSender(worker, () => undefined);
  tenant = await createTestTenant();
  admin = await addMember(tenant, 'console', 'tenant_admin');
  for (const id of switchableModuleIds) await switchModule(tenant, id);
}, 120_000);

afterAll(async () => {
  await stopJobSender(sender);
  await worker.destroy();
});

/** Runs a job as the worker would, a scan unless it is given data, and returns the errors it logged. */
async function run(queue: string, data: object = slot()): Promise<unknown[]> {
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
  );
  return errors;
}

describe('scheduled scans', () => {
  it('include the tools with a scan of their own', () => {
    expect(scans.map(({ queue }) => queue.name)).toEqual(
      expect.arrayContaining([
        'cases.reminder_scan',
        'engage.service_scan',
        'finance.accounts_scan',
        'finder.reminder_scan',
        'fundraising.payment_scan',
        'membership.daily_scan',
        'passport.document_reminder_scan',
        'people.clear_scan',
        'privacy.request_reminder_scan',
        'volunteers.reminder_scan',
      ]),
    );
  });

  it.each(scans.map(({ queue }) => queue.name))('%s runs as the worker', async (queue) => {
    expect(await run(queue)).toEqual([]);
  });

  it('find a document of the organisation that has run out', async () => {
    const by = admin.membershipId;
    await asMigratorIn(tenant.id, async (client) => {
      const kind = await insertRow(client, 'passport.document_kind', kindRow(tenant, by));
      const document = await insertRow(
        client,
        'passport.document',
        documentRow(tenant, by, kind, { title: 'Insurance certificate' }),
      );
      const file = await addCleanFile(client, tenant, by);
      await insertRow(
        client,
        'passport.document_version',
        versionRow(tenant, by, document, file, { number: 1, expires_on: '2026-01-31' }),
      );
    });
    expect(await run('passport.document_reminder_scan')).toEqual([]);
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query('SELECT kind, recipient_membership_id FROM passport.document_reminder'),
    );
    expect(rows).toEqual([{ kind: 'run_out', recipient_membership_id: by }]);
  });

  it('find a bid whose deadline is near', async () => {
    const owner = await asMigratorIn(tenant.id, async (client) => {
      const parts = await addBidParts(client, tenant);
      const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
      await insertRow(client, 'finder.bid', bidRow(tenant, parts, { deadline_on: soon }));
      return parts.member;
    });
    expect(await run('finder.reminder_scan')).toEqual([]);
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query('SELECT step, recipient_membership_id FROM finder.reminder'),
    );
    expect(rows).toEqual([{ step: 'again', recipient_membership_id: owner }]);
  });

  it('find a breach whose 72 hours are running out, and email who may manage breaches', async () => {
    const breach = await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'privacy.breach',
        breachRow(tenant, admin.membershipId, {
          became_aware_at: new Date(Date.now() - 50 * 3_600_000).toISOString(),
          discovered_at: new Date(Date.now() - 50 * 3_600_000).toISOString(),
        }),
      ),
    );
    expect(await run('privacy.request_reminder_scan')).toEqual([]);
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query(
        'SELECT id, breach_id, kind, recipient_membership_id FROM privacy.deadline_reminder',
      ),
    );
    expect(rows).toContainEqual({
      id: expect.any(String) as string,
      breach_id: breach,
      kind: 'due_soon',
      recipient_membership_id: admin.membershipId,
    });

    // The email names the regulator the organisation answers to.
    await asMigratorIn(tenant.id, async (client) => {
      await addPerson(client, tenant, { user_id: admin.userId });
      await client.query(
        `UPDATE app.tenant SET wording = '{"regulator.short": "Data Protection Commission"}' WHERE id = $1`,
        [tenant.id],
      );
    });
    // Everyone who may manage breaches has a row, in no order: this one has an address.
    const reminder = (rows as { id: string; recipient_membership_id: string }[]).find(
      ({ recipient_membership_id }) => recipient_membership_id === admin.membershipId,
    );
    expect(await run('privacy.deadline_reminder_send', { reminderId: reminder?.id })).toEqual([]);
    expect(emails.at(-1)?.subject).toContain('tell the Data Protection Commission by');
  });
});

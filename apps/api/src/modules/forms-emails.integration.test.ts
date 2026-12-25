// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's emails against the test database, as app_worker: the
// scan that finds watchers with something to hear, the email it sends each,
// and the receipt for someone who signed in to answer. The mail server is a
// stand-in that keeps what it was given, and every value is invented.

import { randomUUID } from 'node:crypto';

import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import type { MailSender } from '@pixel-scientists/grants/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { databaseSettings, withClient } from '../../../../packages/db/test/connect.ts';
import {
  addFormsParts,
  responseRow,
  watcherRow,
  type FormsParts,
} from '../../../../packages/db/test/forms/fixtures.ts';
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
import { formsEmailJobs, noticeDue } from './forms-emails.ts';

vi.setConfig({ testTimeout: 60_000 });

type Message = Parameters<MailSender['send']>[0];

const { host, port, database: name, password } = databaseSettings('app_worker', 4);
const worker = createDatabase<unknown>({
  host,
  port,
  database: name,
  password,
  role: 'app_worker',
  maxConnections: 4,
  applicationName: 'tps-api-tests',
});

let sender: JobSender;
let tenant: TestTenant;
let watcher: Member;
let parts: FormsParts;
let watcherId: string;

const messages: Message[] = [];
let answer: Awaited<ReturnType<MailSender['send']>> = { sent: true };
const mail = {
  sender: {
    send: (message: Message) => {
      if (answer.sent) messages.push(message);
      return Promise.resolve(answer);
    },
  },
  portalOrigin: 'https://apply.example.org',
  consoleAddress: 'https://staff.example.org/console',
};

const QUEUES = ['forms.notice_scan', 'forms.notice_send', 'forms.receipt_send', 'forms.place_send'];

const clearJobs = () =>
  withClient('migrator', (client) =>
    client.query(`DELETE FROM pgboss.job WHERE name = ANY($1) AND data ->> 'tenantId' = $2`, [
      QUEUES,
      tenant.id,
    ]),
  );

/** The database stamps the time a response arrives, so the worker's clock runs on instead. */
const later = () => new Date(Date.now() + 5 * 60_000);

const addResponse = (change: Row = {}) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'forms.response', responseRow(tenant, parts, change)),
  );

beforeAll(async () => {
  tenant = await createTestTenant();
  await switchModule(tenant, 'forms');
  sender = await startJobSender(worker, () => undefined);
}, 120_000);

beforeEach(async () => {
  messages.length = 0;
  answer = { sent: true };
  watcher = await addMember(tenant, 'console', 'programme_manager');
  await asMigratorIn(tenant.id, async (client) => {
    await addPerson(client, tenant, {
      user_id: watcher.userId,
      given_name: 'Ada',
      email: 'ada@staff.example.org',
    });
    await client.query('DELETE FROM forms.form_watcher');
    parts = await addFormsParts(client, tenant);
    watcherId = await insertRow(
      client,
      'forms.form_watcher',
      watcherRow(tenant, parts.form, watcher.membershipId),
    );
  });
  await clearJobs();
});

afterAll(async () => {
  await clearJobs();
  await stopJobSender(sender);
  await worker.destroy();
});

/** Runs a forms job as the worker would, in the tenant. */
async function work(queue: string, data: Record<string, unknown>, now = later) {
  const found = formsEmailJobs(mail, now).find((job) => job.queue.name === queue);
  if (found === undefined) throw new Error(`No job for ${queue}.`);
  const result = await runJob(
    { db: worker, sender, logger: { error: () => undefined } },
    defineHandler<unknown, z.ZodObject, 'tenant'>(found.queue, found.handler),
    {
      id: randomUUID(),
      data: { ...data, tenantId: tenant.id, requestId: randomUUID(), causingUserId: null },
    },
  );
  return result.status === 'completed' ? 'completed' : (result.output as unknown);
}

const queued = async () => {
  const { rows } = await withClient('migrator', (client) =>
    client.query<{ data: { watcherId: string } }>(
      `SELECT data FROM pgboss.job WHERE name = 'forms.notice_send' AND data ->> 'tenantId' = $1`,
      [tenant.id],
    ),
  );
  return rows.map(({ data }) => data.watcherId);
};

const scan = (now = later) => work('forms.notice_scan', { slot: randomUUID() }, now);
const tell = () => work('forms.notice_send', { watcherId });

describe('when a daily email is due', () => {
  const due = (toldUntil: string, cutoff: string, zone = 'Europe/London') =>
    noticeDue('daily', new Date(toldUntil), new Date(cutoff), zone);

  it('waits for 8am where the funder is, and goes once that day', () => {
    expect(due('2027-07-01T07:05:00Z', '2027-07-02T06:55:00Z')).toBe(false);
    expect(due('2027-07-01T07:05:00Z', '2027-07-02T07:05:00Z')).toBe(true);
    expect(due('2027-07-02T07:05:00Z', '2027-07-02T07:20:00Z')).toBe(false);
    // 8am in winter is an hour later by UTC, and earlier still in Nairobi.
    expect(due('2027-01-01T08:05:00Z', '2027-01-02T07:30:00Z')).toBe(false);
    expect(due('2027-01-01T08:05:00Z', '2027-01-02T05:05:00Z', 'Africa/Nairobi')).toBe(true);
  });

  it('is made up the same day by a worker that was down at 8am', () => {
    expect(due('2027-07-01T07:05:00Z', '2027-07-02T15:00:00Z')).toBe(true);
  });

  it('is always now for someone who wants to hear soon', () => {
    const at = new Date('2027-07-02T02:00:00Z');
    expect(noticeDue('soon', at, at, 'Europe/London')).toBe(true);
  });
});

describe('telling a member about new responses', () => {
  it('finds the ones with something to hear, and tells them once with a link and no answer', async () => {
    expect(await scan()).toBe('completed');
    expect(await queued()).toEqual([]);

    await addResponse();
    await addResponse();
    await addResponse({
      spam_reason: 'test',
      spam_marked_by: watcher.membershipId,
      spam_marked_at: new Date(),
    });
    expect(await scan()).toBe('completed');
    expect(await queued()).toEqual([watcherId]);

    await tell();
    expect(messages).toHaveLength(1);
    const [message] = messages;
    expect(message?.to).toBe('ada@staff.example.org');
    expect(message?.subject).toMatch(/^2 new responses to /);
    expect(message?.text).toContain('Hello Ada,');
    expect(message?.text).toContain(
      `https://staff.example.org/console/${tenant.slug}/forms/${parts.form}/responses`,
    );
    expect(message?.text).not.toContain('Synthetic Person');

    await clearJobs();
    await tell();
    expect(await scan()).toBe('completed');
    expect(messages).toHaveLength(1);
    expect(await queued()).toEqual([]);
  });

  it('leaves a response sent this minute for the next email, not for never', async () => {
    await addResponse();
    expect(await scan(() => new Date())).toBe('completed');
    expect(await queued()).toEqual([]);
    await scan();
    expect(await queued()).toEqual([watcherId]);
  });

  it('counts again after the mail server was down, and loses nothing', async () => {
    await addResponse();
    answer = { sent: false, code: 'connection_failed' };
    expect(await tell()).toMatchObject({ code: 'internal' });
    await addResponse();
    answer = { sent: true };
    await tell();
    expect(messages.map(({ subject }) => subject)).toEqual([
      expect.stringMatching(/^2 new responses to /),
    ]);
  });

  it('writes to nobody who may no longer read responses, nor about an archived form', async () => {
    await addResponse();
    await asMigratorIn(tenant.id, (client) =>
      client.query(`UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1`, [
        watcher.membershipId,
      ]),
    );
    expect(await scan()).toBe('completed');
    expect(await queued()).toEqual([]);
    await tell();
    expect(messages).toEqual([]);

    await asMigratorIn(tenant.id, async (client) => {
      await client.query(`UPDATE app.membership SET roles = '{programme_manager}' WHERE id = $1`, [
        watcher.membershipId,
      ]);
      await client.query(`UPDATE forms.form SET archived_at = now() WHERE id = $1`, [parts.form]);
    });
    expect(await scan()).toBe('completed');
    expect(await queued()).toEqual([]);
  });

  it('does nothing where forms is switched off', async () => {
    await addResponse();
    await switchModule(tenant, 'forms', false);
    expect(await scan()).toBe('completed');
    await switchModule(tenant, 'forms');
    expect(await queued()).toEqual([]);
  });
});

describe('a receipt', () => {
  const send = (responseId: string) => work('forms.receipt_send', { responseId });

  const answered = async () => {
    const personId = await asMigratorIn(tenant.id, (client) =>
      addPerson(client, tenant, {
        given_name: 'Grace',
        email: `grace.${randomUUID()}@example.org`,
      }),
    );
    return addResponse({ respondent_person_id: personId });
  };

  it('says the response is in, with the funder’s thanks and a link, and none of the answers', async () => {
    const responseId = await answered();
    expect(await send(responseId)).toBe('completed');
    expect(messages).toHaveLength(1);
    const [message] = messages;
    expect(message?.to).toMatch(/^grace\./);
    expect(message?.text).toContain('Hello Grace,');
    expect(message?.text).toContain(
      `https://apply.example.org/${tenant.slug}/form-responses/${responseId}`,
    );
    expect(message?.text).not.toContain('Synthetic Person');
  });

  it('says who is on the waiting list, and leaves out the thanks for those with a place', async () => {
    const first = await answered();
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE forms.form SET response_limit = 1, waiting_list = true, respondents = 'signed_in',
                confirmation_message = 'See you there.'
          WHERE id = $1`,
        [parts.form],
      ),
    );
    const waiting = await answered();
    expect(await send(first)).toBe('completed');
    expect(await send(waiting)).toBe('completed');
    expect(messages.map(({ text }) => text.includes('See you there.'))).toEqual([true, false]);
    expect(messages[1]?.subject).toContain('You are on the waiting list');

    // A place that is given is told only while it stands.
    const give = () => work('forms.place_send', { responseId: waiting });
    expect(await give()).toBe('completed');
    expect(messages).toHaveLength(2);
    await asMigratorIn(tenant.id, async (client) => {
      const place = 'UPDATE forms.response SET place = $2 WHERE id = $1';
      await client.query(place, [first, 'given_up']);
      await client.query(place, [waiting, 'held']);
    });
    expect(await give()).toBe('completed');
    expect(messages[2]?.subject).toContain('You have a place');
    expect(messages[2]?.text).toContain('See you there.');
    expect(messages[2]?.text).toContain(`/${tenant.slug}/form-responses/${waiting}`);
  });

  it('is not sent once the person has been erased', async () => {
    const responseId = await answered();
    await asMigratorIn(tenant.id, async (client) => {
      const whose = `(SELECT respondent_person_id FROM forms.response WHERE id = $1)`;
      await client.query(
        `UPDATE party.person SET given_name = NULL, family_name = NULL, phone = NULL,
                email = id::text || '@erased.invalid'
          WHERE id = ${whose}`,
        [responseId],
      );
      await client.query(`UPDATE party.party SET status = 'erased' WHERE id = ${whose}`, [
        responseId,
      ]);
    });
    expect(await send(responseId)).toBe('completed');
    expect(messages).toEqual([]);
  });

  it('is tried again when the mail server is down', async () => {
    answer = { sent: false, code: 'timeout' };
    expect(await send(await answered())).toMatchObject({ code: 'internal' });
  });

  it('refuses a job that names no response of this funder', async () => {
    expect(await send(randomUUID())).toMatchObject({
      code: 'not_found',
    });
  });
});

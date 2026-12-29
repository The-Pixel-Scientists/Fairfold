// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The conversations waiting across every submission, through the whole API
// against the test database as app_api: what puts one on the list and takes
// it off, whose it is, its order and pages, who may read it, and that it
// never holds a word of a message or another tenant's conversation.

import { randomUUID } from 'node:crypto';

import type { WaitingConversationList } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { startMessagesApi, SUBJECT, type MessagesApi } from './messages-api.ts';
import { switchModule } from './modules-on.ts';
import { answer } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41196');
}, 60_000);

afterAll(async () => {
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const PATH = '/console/waiting-conversations';

const read = (query = '', member: Member = t.managerA) =>
  answer<WaitingConversationList>(t.send(member, 'GET', `${PATH}${query}`));

/** The list, keeping to these conversations: the file's other tests leave some of their own. */
const among = async (ids: readonly string[], query = '') =>
  (await read(query)).conversations.filter(({ id }) => ids.includes(id));

/** An email held in the conversation, as the relay's job leaves one. */
const heldEmail = async (applicationId: string, threadId: string, receivedAt: string) => {
  const [application] = await t.rows<{ applicant_person_id: string }>(
    'SELECT applicant_person_id FROM grants.application WHERE id = $1',
    [applicationId],
  );
  return asMigratorIn(t.tenantA.id, (client) =>
    insertRow(client, 'grants.message_email', {
      tenant_id: t.tenantA.id,
      thread_id: threadId,
      person_id: application?.applicant_person_id,
      from_name: 'Synthetic sender',
      from_address: 'other@home.example.net',
      state: 'waiting',
      held_for: 'other_sender',
      body: 'Synthetic held email',
      received_at: receivedAt,
    }),
  );
};

const markRead = async (applicationId: string, threadId: string) => {
  const sent = await t.send(t.managerA, 'POST', t.staffPath(applicationId, `/${threadId}/read`));
  expect(sent.statusCode).toBe(204);
};

describe('what waits', () => {
  it('lists a conversation while it has a message nobody has opened, and never one staff wrote', async () => {
    const { id, round } = await t.submitted();
    const theirs = await t.applicantStarted(id);
    const ours = await t.staffStarted(id);
    await answer(t.sendApplicant(id, theirs.id), 201);

    const [row, ...others] = await among([theirs.id, ours.id]);
    expect(others).toEqual([]);
    expect(row).toEqual({
      id: theirs.id,
      submissionId: id,
      subject: SUBJECT,
      with: null,
      applicant: expect.any(String) as string,
      programme: expect.any(String) as string,
      unreadCount: 2,
      heldCount: 0,
      waitingSince: theirs.messages[0]?.sentAt,
      officer: null,
    });
    expect(row?.applicant).not.toBe('');
    expect(round.open.round.id).toBeTruthy();

    // Opened by one member, it waits for nobody, until the applicant writes again.
    await markRead(id, theirs.id);
    expect(await among([theirs.id])).toEqual([]);
    await answer(t.sendApplicant(id, theirs.id), 201);
    expect(await among([theirs.id])).toMatchObject([{ unreadCount: 1 }]);

    // An answer to a conversation the funder started counts as well.
    await answer(t.sendApplicant(id, ours.id), 201);
    expect(await among([ours.id])).toMatchObject([{ unreadCount: 1 }]);
  });

  it('keeps one with a held email until somebody decides on it, opened or not', async () => {
    const { id } = await t.submitted();
    const { id: thread } = await t.staffStarted(id);
    const email = await heldEmail(id, thread, '2026-10-01T09:00:00Z');
    await markRead(id, thread);

    expect(await among([thread])).toMatchObject([
      { unreadCount: 0, heldCount: 1, waitingSince: '2026-10-01T09:00:00.000Z' },
    ]);
    await answer(
      t.send(t.managerA, 'PUT', t.staffPath(id, `/${thread}/emails/${email}`), {
        decision: 'discard',
      }),
    );
    expect(await among([thread])).toEqual([]);
  });

  it('puts the longest waiting first, whether it is a message or an email that waits', async () => {
    const { id } = await t.submitted();
    const message = await t.applicantStarted(id);
    const both = await t.applicantStarted(id);
    const email = await t.staffStarted(id);
    await heldEmail(id, both.id, '2026-09-02T09:00:00Z');
    await heldEmail(id, email.id, '2026-09-01T09:00:00Z');
    await heldEmail(id, email.id, '2026-09-20T09:00:00Z');

    expect(
      (await among([message.id, both.id, email.id])).map((row) => [
        row.id,
        row.unreadCount,
        row.heldCount,
      ]),
    ).toEqual([
      [email.id, 0, 2],
      [both.id, 1, 1],
      [message.id, 1, 0],
    ]);
  });

  it('names the one person a conversation is with', async () => {
    const { id } = await t.submitted();
    const { member, personId } = await t.colleague(id);
    const { id: thread } = await t.staffStarted(id, { personId });
    await answer(t.sendApplicant(id, thread, undefined, member), 201);

    const [row] = await among([thread]);
    expect(row?.with?.personId).toBe(personId);
    expect(row?.with?.name).toContain('Tom');
  });
});

describe('whose it is', () => {
  it('goes by the submission’s owner, then by the grant’s case officer, and counts the caller’s', async () => {
    const { id } = await t.submitted();
    const { id: thread } = await t.applicantStarted(id);
    const before = (await read()).counts;
    expect(await among([thread], '?officer=me')).toEqual([]);

    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/owner`, {
        ownerId: t.managerA.membershipId,
      }),
    );
    const [mine] = await among([thread], '?officer=me');
    expect(mine?.officer?.membershipId).toBe(t.managerA.membershipId);
    expect((await read()).counts).toEqual({ all: before.all, mine: before.mine + 1 });

    // Somebody else is named on the grant itself, which wins from the day it starts.
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `INSERT INTO grants.grant_role
           (tenant_id, application_id, role, membership_id, starts_on, created_by)
         VALUES ($1, $2, 'case_officer', $3, '2026-01-01', $4)`,
        [t.tenantA.id, id, t.adminA.membershipId, t.managerA.membershipId],
      ),
    );
    expect(await among([thread], '?officer=me')).toEqual([]);
    const [theirs] = await among([thread]);
    expect(theirs?.officer?.membershipId).toBe(t.adminA.membershipId);
    expect((await read()).counts).toEqual(before);
  });

  it('gives a page at a time, and the last one for a page past the end', async () => {
    const { id } = await t.submitted();
    const { id: thread } = await t.staffStarted(id);
    // Threads made in the database, as 51 through the API would take minutes.
    const made = await asMigratorIn(t.tenantA.id, async (client) => {
      const ids: string[] = [];
      for (let n = 0; n < 51; n += 1) {
        const other = await insertRow(client, 'app.message_thread', {
          tenant_id: t.tenantA.id,
          subject: `Synthetic subject ${String(n)}`,
        });
        await client.query(
          `INSERT INTO grants.application_message (tenant_id, application_id, thread_id)
           VALUES ($1, $2, $3)`,
          [t.tenantA.id, id, other],
        );
        ids.push(other);
      }
      return ids;
    });
    for (const other of made) await heldEmail(id, other, '2026-08-01T09:00:00Z');

    const first = await read();
    expect(first).toMatchObject({ page: 1, counts: { all: expect.any(Number) as number } });
    expect(first.conversations).toHaveLength(50);
    expect(first.pages).toBe(Math.ceil(first.counts.all / 50));
    const second = await read('?page=2');
    expect(second.page).toBe(2);
    const ids = new Set(first.conversations.map((row) => row.id));
    expect(second.conversations.filter((row) => ids.has(row.id))).toEqual([]);
    expect(await read('?page=9999')).toMatchObject({ page: first.pages, pages: first.pages });
    // Staff wrote the only message there, so it never joined them.
    expect(first.conversations.some((row) => row.id === thread)).toBe(false);
    await t.rows(`DELETE FROM grants.message_email WHERE thread_id = ANY($1)`, [made]);
  });
});

describe('who may read it', () => {
  it('refuses members without the permission, applicants and signed-out callers', async () => {
    for (const member of [t.grace, t.adminA]) {
      expect((await t.send(member, 'GET', PATH)).statusCode).toBe(403);
    }
    expect((await t.send(t.ann, 'GET', PATH, undefined, 'console')).statusCode).not.toBe(200);
    expect((await t.send(undefined, 'GET', PATH)).statusCode).toBe(401);
    expect((await t.send(t.managerA, 'GET', `${PATH}?officer=${randomUUID()}`)).statusCode).toBe(
      400,
    );
  });

  it('gives another tenant none of them, and 404 while grants is switched off', async () => {
    const { id } = await t.submitted();
    await t.applicantStarted(id);
    expect((await read()).counts.all).toBeGreaterThan(0);
    expect(await read('', t.managerB)).toEqual({
      conversations: [],
      counts: { all: 0, mine: 0 },
      page: 1,
      pages: 1,
    });

    await switchModule(t.tenantA, 'grants', false);
    try {
      expect((await t.send(t.managerA, 'GET', PATH)).statusCode).toBe(404);
    } finally {
      await switchModule(t.tenantA, 'grants');
    }
  });

  it('holds no word of a message or an email, and records no read of one', async () => {
    const { id } = await t.submitted();
    const { id: thread } = await t.applicantStarted(id);
    await heldEmail(id, thread, '2026-10-03T09:00:00Z');

    const { body } = await t.send(t.managerA, 'GET', PATH);
    expect(body).toContain(thread);
    expect(body).not.toMatch(/applicant reply|held email|Synthetic sender|home\.example/);
    expect(await t.eventsOf('grants.application.messages_viewed', id)).toEqual([]);
  });
});

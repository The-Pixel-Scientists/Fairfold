// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Conversations between the people on an application and the funder through
// the whole API against the test database, as app_api, for two tenants: who may
// read, start and send, who else a conversation is open to, that the side and
// author come from the session, what each side sees and counts as unread, and
// what the tables and audit log hold (never a subject or a body).

import { randomUUID } from 'node:crypto';

import { conversationMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { MESSAGE, REPLY, startMessagesApi, SUBJECT, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41121');
}, 60_000);

afterAll(async () => {
  // Leave no waiting job for a worker started by a later test file to send.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const threadsOf = (id: string) =>
  t.rows<{ thread_id: string }>(
    'SELECT thread_id FROM grants.application_message WHERE application_id = $1',
    [id],
  );

const messagesOf = (id: string) =>
  t.rows<{
    side: string;
    body: string;
    author_membership_id: string | null;
    author_person_id: string | null;
  }>(
    `SELECT m.side, m.body, m.author_membership_id, m.author_person_id
       FROM app.message m JOIN grants.application_message l ON l.thread_id = m.thread_id
      WHERE l.application_id = $1 ORDER BY m.created_at, m.id`,
    [id],
  );

const readTimes = async (conversationId: string) =>
  (
    await t.rows<{ applicant_read_at: Date | null; staff_read_at: Date | null }>(
      'SELECT applicant_read_at, staff_read_at FROM app.message_thread WHERE id = $1',
      [conversationId],
    )
  )[0];

const personOf = async (id: string) =>
  (
    await t.rows<{ applicant_person_id: string }>(
      'SELECT applicant_person_id FROM grants.application WHERE id = $1',
      [id],
    )
  )[0]?.applicant_person_id;

const NOBODY = randomUUID();

describe('starting a conversation', () => {
  it('takes any number on an application, each with its own subject and messages', async () => {
    const { id } = await t.submitted();
    const mine = await t.applicantStarted(id);
    const theirs = await t.staffStarted(id, { subject: 'Synthetic bank details' });

    expect(mine).toMatchObject({ subject: SUBJECT, justYou: false, messageCount: 1 });
    expect(mine.messages[0]).toMatchObject({ side: 'applicant', mine: true, body: REPLY });
    expect(theirs).toMatchObject({
      subject: 'Synthetic bank details',
      with: null,
      messageCount: 1,
      held: [],
    });
    expect(await threadsOf(id)).toHaveLength(2);
    const list = await t.staffList(id);
    expect(list.conversations.map((one) => one.id)).toEqual([theirs.id, mine.id]);
    expect((await t.applicantList(id)).conversations.map((one) => one.id)).toEqual([
      theirs.id,
      mine.id,
    ]);
  });

  it('writes as the session’s person, and audits ids and the side only', async () => {
    const { id } = await t.submitted();
    const { messages } = await t.applicantStarted(id);

    expect(await messagesOf(id)).toEqual([
      {
        side: 'applicant',
        body: REPLY,
        author_membership_id: null,
        author_person_id: await personOf(id),
      },
    ]);
    const [event] = await t.eventsOf<{ subject_party_id: string; changes: object }>(
      'grants.application.message_sent',
      id,
    );
    expect(event?.subject_party_id).toBe(await personOf(id));
    expect(JSON.stringify(event?.changes)).toContain(messages[0]?.id);
    expect(JSON.stringify(event?.changes)).not.toContain('Synthetic');
  });

  it('writes a funder message as the session’s member, and the applicant sees it from the funder alone', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await answer<{ id: string }>(t.startStaff(id, {}, t.ada), 201);

    expect((await t.staffRead(id, conversation)).messages[0]).toMatchObject({
      side: 'staff',
      authorName: 'Ada Lovelace',
    });
    expect((await messagesOf(id))[0]).toMatchObject({
      side: 'staff',
      author_membership_id: t.ada.membershipId,
      author_person_id: null,
    });
    const seen = await t.applicantRead(id, conversation);
    expect(seen.messages).toEqual([
      expect.objectContaining({ side: 'staff', authorName: null, body: MESSAGE, unread: true }),
    ]);
    expect(JSON.stringify([seen, await t.applicantList(id)])).not.toMatch(
      new RegExp(`Lovelace|${t.ada.membershipId}`),
    );
  });

  it('tells staff whose grant it is, who is on it and whether replies come by email', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const list = await t.staffList(id);

    expect(list).toMatchObject({ awarded: false, conversations: [], repliesByEmail: false });
    expect(list.applicant).not.toBe('');
    expect(list.people).toEqual([
      expect.objectContaining({ personId: await personOf(id), part: 'applicant', hasEmail: true }),
      expect.objectContaining({ personId: tom.personId, part: 'colleague', hasEmail: true }),
    ]);
  });

  it('takes no side, author or thread from the body, and refuses unwritable text', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await t.applicantStarted(id);
    const start = { subject: SUBJECT, body: REPLY };
    const refusals = await Promise.all([
      t.send(t.ann, 'POST', t.mine(id), { ...start, side: 'staff' }, 'portal'),
      t.send(t.ann, 'POST', t.mine(id), { ...start, personId: null }, 'portal'),
      t.send(t.ann, 'POST', t.mine(id), { body: REPLY }, 'portal'),
      t.send(t.managerA, 'POST', t.staffPath(id), {
        ...start,
        personId: null,
        wordsInEmail: true,
        authorId: t.ada.membershipId,
      }),
      t.startStaff(id, { subject: ' ' }),
      t.startStaff(id, { subject: 'Two\nlines' }),
      t.startStaff(id, { body: ' ' }),
      t.sendStaff(id, conversation, 'x'.repeat(10_001)),
      t.sendStaff(id, conversation, 'Look at <b>this</b>'),
    ]);

    expect(new Set(refusals.map((response) => response.statusCode))).toEqual(new Set([400]));
    expect(refusals[7].body).not.toContain('xxxx');
    expect(await messagesOf(id)).toHaveLength(1);
  });

  it('is idempotent: the same key starts one conversation and sends one message', async () => {
    const { id } = await t.submitted();
    const [startKey, sendKey, mineKey, replyKey] = Array.from({ length: 4 }, () => randomUUID());
    const twice = async (send: () => ReturnType<typeof t.startStaff>) => {
      const [first, again] = [
        await answer<{ id: string; messages: { id: string }[] }>(send(), 201),
        await answer<{ id: string; messages: { id: string }[] }>(send(), 201),
      ];
      expect(again.id).toBe(first.id);
      expect(again.messages).toHaveLength(first.messages.length);
      return first.id;
    };

    const theirs = await twice(() => t.startStaff(id, {}, t.managerA, startKey));
    await twice(() => t.sendStaff(id, theirs, MESSAGE, t.managerA, sendKey));
    const mine = await twice(() => t.startApplicant(id, {}, t.ann, mineKey));
    await twice(() => t.sendApplicant(id, mine, REPLY, t.ann, replyKey));
    expect(await threadsOf(id)).toHaveLength(2);
    expect(await messagesOf(id)).toHaveLength(4);
  });

  it('changes no application, stage or decision', async () => {
    const { id } = await t.submitted();
    const state = () =>
      t.rows(
        `SELECT a.status, a.stage_id, a.updated_by,
                (SELECT count(*) FROM grants.decision d WHERE d.application_id = a.id) AS decisions
           FROM grants.application a WHERE a.id = $1`,
        [id],
      );
    const before = await state();

    const { id: conversation } = await t.staffStarted(id);
    await answer(t.sendApplicant(id, conversation), 201);

    expect(await state()).toEqual(before);
  });
});

describe('a conversation with one person', () => {
  it('is open to them and staff alone, the applicant included', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const shared = await t.staffStarted(id);
    const private_ = await t.staffStarted(id, {
      subject: 'Synthetic private subject',
      personId: tom.personId,
    });
    expect(private_.with).toEqual({ personId: tom.personId, name: expect.any(String) as string });

    const toms = await t.applicantList(id, tom.member);
    expect(toms.conversations.map(({ id: one, justYou }) => [one, justYou])).toEqual([
      [private_.id, true],
      [shared.id, false],
    ]);
    expect(await answer(t.sendApplicant(id, private_.id, REPLY, tom.member), 201)).toMatchObject({
      messageCount: 2,
    });

    // Ann made the application, and still sees no trace of it.
    expect((await t.applicantList(id)).conversations.map((one) => one.id)).toEqual([shared.id]);
    const missing = await t.send(t.ann, 'GET', t.mine(id, `/${NOBODY}`), undefined, 'portal');
    for (const [method, tail, body] of [
      ['GET', '', undefined],
      ['POST', '/messages', { body: REPLY }],
      ['POST', '/read', undefined],
    ] as const) {
      expectLooksMissing(
        await t.send(t.ann, method, t.mine(id, `/${private_.id}${tail}`), body, 'portal'),
        missing,
      );
    }
    expect(await t.applicantMessages(id)).toHaveLength(1);
  });

  it('shows the others on an application who wrote each of their own messages', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.applicantStarted(id);
    await answer(t.sendApplicant(id, conversation, `${REPLY} too`, tom.member), 201);

    const seen = (await t.applicantRead(id, conversation, tom.member)).messages;
    expect(seen.map(({ mine }) => mine)).toEqual([false, true]);
    expect(seen[0]?.authorName).toContain('Ada');
  });

  it('starts with nobody who is not on the application, and goes no further once they leave', async () => {
    const { id } = await t.submitted();
    const other = await t.submitted(t.ben);
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id, { personId: tom.personId });

    for (const personId of [NOBODY, await personOf(other.id)]) {
      const refused = await t.startStaff(id, { personId });
      expect(refused.statusCode).toBe(409);
      expect(refused.json<Problem>().detail).toBe(conversationMessages.personGone);
    }

    await t.leaves(tom.personId);
    expect((await t.sendStaff(id, conversation)).statusCode).toBe(409);
    expect((await t.startStaff(id, { personId: tom.personId })).statusCode).toBe(409);
    // It is still there for staff to read.
    expect((await t.staffRead(id, conversation)).messages).toHaveLength(1);
    expect((await t.send(tom.member, 'GET', t.mine(id), undefined, 'portal')).statusCode).toBe(404);
  });
});

describe('reading and marking read', () => {
  it('counts unread for the caller’s side only, and marking read changes only that side of that one', async () => {
    const { id } = await t.submitted();
    const { id: first } = await t.applicantStarted(id);
    await answer(t.sendStaff(id, first), 201);
    await answer(t.sendStaff(id, first, `${MESSAGE} again`), 201);
    const { id: second } = await t.staffStarted(id);

    expect(await t.staffList(id)).toMatchObject({ unreadCount: 1 });
    expect(await t.applicantList(id)).toMatchObject({ unreadCount: 3 });
    expect(await readTimes(first)).toEqual({ applicant_read_at: null, staff_read_at: null });

    const read = await t.send(t.ann, 'POST', t.mine(id, `/${first}/read`), undefined, 'portal');
    expect(read.statusCode).toBe(204);
    expect(await t.applicantList(id)).toMatchObject({ unreadCount: 1 });
    expect(await t.applicantRead(id, second)).toMatchObject({ unreadCount: 1 });
    expect(await t.staffList(id)).toMatchObject({ unreadCount: 1 });
    const afterApplicant = await readTimes(first);
    expect(afterApplicant?.applicant_read_at).toBeInstanceOf(Date);
    expect(afterApplicant?.staff_read_at).toBeNull();

    expect((await t.send(t.managerA, 'POST', t.staffPath(id, `/${first}/read`))).statusCode).toBe(
      204,
    );
    expect(await t.staffList(id)).toMatchObject({ unreadCount: 0 });
    expect((await readTimes(first))?.applicant_read_at).toEqual(afterApplicant?.applicant_read_at);
  });

  it('answers an empty list before anybody writes', async () => {
    const { id } = await t.submitted();

    expect(await t.applicantList(id)).toEqual({ conversations: [], unreadCount: 0 });
    expect(await t.staffList(id)).toMatchObject({
      conversations: [],
      unreadCount: 0,
      heldCount: 0,
    });
  });

  it('records each time staff open a conversation, not the list, and never a word of it', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await t.staffStarted(id);
    await t.staffList(id);
    await t.applicantRead(id, conversation);
    await t.staffRead(id, conversation);
    await t.staffRead(id, conversation);

    const events = await t.eventsOf<{
      actor_id: string;
      subject_party_id: string;
      changes: object;
    }>('grants.application.messages_viewed', id);
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event).toMatchObject({
        actor_id: t.managerA.membershipId,
        subject_party_id: await personOf(id),
      });
      expect(JSON.stringify(event)).not.toContain('Synthetic');
    }
  });
});

describe('who may use the conversation routes', () => {
  const staffRoutes = (id: string, conversation: string) =>
    [
      ['GET', t.staffPath(id), undefined],
      [
        'POST',
        t.staffPath(id),
        { subject: SUBJECT, body: MESSAGE, personId: null, wordsInEmail: true },
      ],
      ['GET', t.staffPath(id, `/${conversation}`), undefined],
      ['POST', t.staffPath(id, `/${conversation}/messages`), { body: MESSAGE, wordsInEmail: true }],
      ['POST', t.staffPath(id, `/${conversation}/read`), undefined],
      ['GET', t.staffPath(id, `/${conversation}/files/${NOBODY}`), undefined],
      ['PUT', t.staffPath(id, `/${conversation}/emails/${NOBODY}`), { decision: 'add' }],
    ] as const;
  const portalRoutes = (id: string, conversation: string) =>
    [
      ['GET', t.mine(id), undefined],
      ['POST', t.mine(id), { subject: SUBJECT, body: REPLY }],
      ['GET', t.mine(id, `/${conversation}`), undefined],
      ['POST', t.mine(id, `/${conversation}/messages`), { body: REPLY }],
      ['POST', t.mine(id, `/${conversation}/read`), undefined],
      ['GET', t.mine(id, `/${conversation}/files/${NOBODY}`), undefined],
    ] as const;

  it('refuses members without the permission, the wrong app and signed-out callers', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await t.applicantStarted(id);

    for (const [method, url, body] of staffRoutes(id, conversation)) {
      for (const member of [t.grace, t.adminA]) {
        expect((await t.send(member, method, url, body)).statusCode, url).toBe(403);
      }
      expect((await t.send(t.ann, method, url, body, 'console')).statusCode, url).not.toBe(200);
      expect((await t.send(undefined, method, url, body)).statusCode, url).toBe(401);
    }
    for (const [method, url, body] of portalRoutes(id, conversation)) {
      expect((await t.send(t.managerA, method, url, body, 'portal')).statusCode, url).toBe(403);
      expect((await t.send(undefined, method, url, body)).statusCode, url).toBe(401);
    }
    expect(await messagesOf(id)).toHaveLength(1);
  });

  it('lets a member who may only read applications read what was said and write nothing', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await t.applicantStarted(id);
    const given = async (key: string, permissions: string) => {
      await t.rows(
        `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
         VALUES ($1, $2, $2, $3, $4, $4)`,
        [t.tenantA.id, key, permissions, t.managerA.membershipId],
      );
      const actor = await addActor(t.tenantA, [key]);
      return { ...actor, membershipId: actor.id, app: 'console' as const };
    };
    const reader = await given('custom_reads', '{grants.applications.read}');
    const writer = await given('custom_writes', '{grants.applications.message}');
    const both = await given(
      'custom_reads_writes',
      '{grants.applications.read,grants.applications.message}',
    );

    for (const [method, url, body] of staffRoutes(id, conversation)) {
      const writes = method === 'PUT' || (method === 'POST' && !url.endsWith('/read'));
      const { statusCode } = await t.send(reader, method, url, body);
      if (writes) expect(statusCode, url).toBe(403);
      else expect(statusCode, url).not.toBe(403);
      // Writing answers with the conversation, so it opens nothing by itself.
      expect((await t.send(writer, method, url, body)).statusCode, url).toBe(403);
    }
    expect(await messagesOf(id)).toHaveLength(1);
    await answer(t.startStaff(id, {}, both), 201);
    expect(await messagesOf(id)).toHaveLength(2);
  });

  it('answers another applicant, another tenant, a draft and a missing id as one missing record', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await t.applicantStarted(id);
    const other = await t.submitted(t.ben);
    const { id: bens } = await answer<{ id: string }>(t.startApplicant(other.id, {}, t.ben), 201);
    const draft = await t.aDraft(t.ann, (await t.reviewRound()).open.round.id);

    const missing = await t.send(t.ann, 'GET', t.mine(randomUUID()), undefined, 'portal');
    for (const member of [t.ben, t.cat]) {
      for (const [method, url, body] of portalRoutes(id, conversation)) {
        expectLooksMissing(await t.send(member, method, url, body, 'portal'), missing);
      }
    }
    for (const [method, url, body] of [
      ...portalRoutes(draft.id, conversation),
      // Somebody else's conversation, by way of the caller's own application.
      ...portalRoutes(id, bens).slice(2),
    ]) {
      expectLooksMissing(await t.send(t.ann, method, url, body, 'portal'), missing);
    }

    const missingStaff = await t.send(t.managerA, 'GET', t.staffPath(randomUUID()));
    for (const [method, url, body] of staffRoutes(id, conversation)) {
      expectLooksMissing(await t.send(t.managerB, method, url, body), missingStaff);
    }
    for (const [method, url, body] of [
      ...staffRoutes(draft.id, conversation),
      ...staffRoutes(other.id, conversation).slice(2),
    ]) {
      expectLooksMissing(await t.send(t.managerA, method, url, body), missingStaff);
    }
    expect(await messagesOf(id)).toHaveLength(1);
    expect(await messagesOf(draft.id)).toEqual([]);
  });

  it('answers 404 on every route while grants is switched off for the tenant', async () => {
    const { id } = await t.submitted();
    const { id: conversation } = await t.applicantStarted(id);
    await switchModule(t.tenantA, 'grants', false);
    try {
      for (const [method, url, body] of portalRoutes(id, conversation)) {
        expect((await t.send(t.ann, method, url, body, 'portal')).statusCode, url).toBe(404);
      }
      for (const [method, url, body] of staffRoutes(id, conversation)) {
        expect((await t.send(t.managerA, method, url, body)).statusCode, url).toBe(404);
      }
    } finally {
      await switchModule(t.tenantA, 'grants');
    }
    expect(await messagesOf(id)).toHaveLength(1);
  });

  it('gives a reviewer, assigned or not, no message in any response', async () => {
    const { round, submissionId } = await t.assigned(t.grace);
    const { id: conversation } = await t.applicantStarted(submissionId);
    await answer(t.sendStaff(submissionId, conversation), 201);
    const assignment = (await t.assignmentsOf(submissionId)).get(t.grace.membershipId) ?? '';

    const bodies = (
      await Promise.all([
        ...t
          .reviewerRoutes(assignment, round.need.id)
          .filter(([method]) => method === 'GET')
          .map(([method, url]) => t.send(t.grace, method, url)),
        ...[t.grace, t.alan].flatMap((member) => [
          t.send(member, 'GET', t.staffPath(submissionId)),
          t.send(member, 'GET', t.staffPath(submissionId, `/${conversation}`)),
        ]),
      ])
    ).map((response) => response.body);

    for (const body of bodies) expect(body).not.toMatch(/Synthetic|funder message|applicant reply/);
  });
});

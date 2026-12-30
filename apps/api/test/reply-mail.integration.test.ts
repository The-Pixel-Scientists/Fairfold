// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Replies by email to a conversation (ADR 0096), from the mail relay's route
// to the conversation, against the test database and storage: which become a
// message, whose, and which wait for staff with the reason; that nothing sent
// to a conversation is dropped or repeated; what staff do with one that
// waits; and that no raw email is kept once it is read. An email staff copy to
// the mail log goes through the same route, and is filed with its attachment.

import { randomBytes, randomUUID } from 'node:crypto';

import { withTenant } from '@pixel-scientists/db';
import { REPLY_MARKER } from '@pixel-scientists/grants/contracts';
import type { StaffConversationDetail } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { Secret } from '../src/config.ts';
import { mailLogJob } from '../src/email/inbound/job.ts';
import { replyMailJob } from '../src/email/inbound/replies.ts';
import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
import { MESSAGE, startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 60_000 });

const RELAY = 'mx.fairfold.test';
const SECRET = 'synthetic-relay-secret-0123456789abcdef'; // gitleaks:allow
const files = createFileService(loadFileSettings(process.env));
const { handler } = replyMailJob({ files, authservId: RELAY });

let t: MessagesApi;

/** Somebody on the team, or who was until they left, by the record that holds their address. */
async function colleagueOnTheTeam(email: string, status: 'active' | 'removed') {
  const officer = await addMember(t.tenantA, 'console', 'programme_manager');
  return asMigratorIn(t.tenantA.id, async (client) => {
    await client.query('UPDATE app.membership SET status = $2 WHERE id = $1', [
      officer.membershipId,
      status,
    ]);
    return addPerson(client, t.tenantA, { user_id: officer.userId, email });
  });
}

const clearJobs = () =>
  t.rows(
    "DELETE FROM pgboss.job WHERE name IN ('grants.message_notification', 'grants.reply_mail', 'crm.mail_log')",
  );

beforeAll(async () => {
  t = await startMessagesApi(
    '41544',
    (database) => ({
      database,
      settings: {
        crm: undefined,
        marketing: undefined,
        forms: undefined,
        assure: { registryKeys: {}, sanctionsListUrl: undefined },
        mailLog: {
          secret: new Secret(SECRET),
          domain: 'log.example.org',
          localPart: 'records',
          authservId: RELAY,
        },
      },
    }),
    files,
  );
}, 60_000);

afterAll(async () => {
  await clearJobs();
  await t.close();
});

interface Reply {
  readonly from: string;
  readonly to: string;
  readonly body?: string;
  /** Whether the relay vouches for the sender's domain. */
  readonly vouched?: boolean;
  readonly headers?: readonly string[];
  readonly messageId?: string;
  readonly attachments?: readonly { readonly name: string; readonly bytes: Buffer }[];
}

/** An email as the relay posts it, with the relay's own word on the sender at the top. */
function emailOf(reply: Reply): Buffer {
  const domain = /@([^>]+)/.exec(reply.from)?.[1] ?? '';
  const boundary = 'synthetic-boundary';
  const text = ['Content-Type: text/plain; charset=utf-8', '', reply.body ?? 'On Friday.'];
  const attached = reply.attachments ?? [];
  const lines = [
    `Authentication-Results: ${RELAY}; dkim=${reply.vouched === false ? 'none' : 'pass'} header.d=${domain}`,
    `From: ${reply.from}`,
    `To: ${reply.to}`,
    'Subject: Re: the roof',
    `Message-ID: ${reply.messageId ?? `<${randomUUID()}@mail.example.org>`}`,
    ...(reply.headers ?? []),
    'MIME-Version: 1.0',
    ...(attached.length === 0
      ? text
      : [
          `Content-Type: multipart/mixed; boundary="${boundary}"`,
          '',
          `--${boundary}`,
          ...text,
          ...attached.flatMap(({ name, bytes }) => [
            `--${boundary}`,
            `Content-Type: application/octet-stream; name="${name}"`,
            `Content-Disposition: attachment; filename="${name}"`,
            'Content-Transfer-Encoding: base64',
            '',
            bytes.toString('base64'),
          ]),
          `--${boundary}--`,
        ]),
    '',
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

const post = (recipient: string, message: Buffer, secret = SECRET) =>
  t.send(
    undefined,
    'POST',
    '/public/mail-log',
    { recipient, message: message.toString('base64') },
    'console',
    null,
    randomUUID(),
    { authorization: `Bearer ${secret}` },
  );

/** What the job could not read for a reason other than the email itself. */
const failures: unknown[] = [];

/** Runs the reply job for tenant A, as the worker would. */
const readReplies = (tenantId = t.tenantA.id) =>
  withTenant(t.worker, trustedTenantId(tenantId), (trx) =>
    handler(trx, {
      id: randomUUID(),
      data: { slot: randomUUID() },
      context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
      recordsFailure: (_, error) => failures.push(error),
    }),
  );

async function arrives(reply: Reply) {
  const response = await post(reply.to, emailOf(reply));
  expect(response.statusCode).toBe(202);
  await readReplies();
  expect(failures).toEqual([]);
}

/** A conversation whose emails have gone, with each person's own reply address in it. */
async function emailed(options: { readonly withTomAlone?: boolean } = {}) {
  const { id, email } = await t.submitted();
  const tom = await t.colleague(id);
  const { id: conversation } = await t.staffStarted(
    id,
    options.withTomAlone === true ? { personId: tom.personId } : {},
  );
  for (const row of await t.notifications([id])) {
    await t.runNotification(t.tenantA.id, { notificationId: row.id });
  }
  const addressOf = (to: string) =>
    t.sent.findLast((sent) => sent.to === to)?.conversation?.replyTo ?? '';
  return { id, conversation, ada: email, tom, addressOf };
}

const read = (id: string, conversation: string) => t.staffRead(id, conversation);

const inbox = (conversation: string) =>
  t.rows<{ status: string; problem: string | null; wiped: boolean }>(
    `SELECT i.status, i.problem, i.message IS NULL AS wiped FROM grants.reply_inbox i
       JOIN grants.message_address d ON d.id = i.address_id
      WHERE d.thread_id = $1 ORDER BY i.received_at, i.id`,
    [conversation],
  );

const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

describe('a reply from somebody in the conversation', () => {
  it('becomes their message, without the email it answers, and the raw email goes', async () => {
    const { id, conversation, ada, addressOf } = await emailed();
    await arrives({
      from: `Ada <${ada}>`,
      to: addressOf(ada),
      body: `Synthetic reply: on Friday.\r\n\r\nOn Mon, Riverside <x@example.org> wrote:\r\n> ${REPLY_MARKER}\r\n>\r\n> ${MESSAGE}`,
    });

    const detail = await read(id, conversation);
    expect(detail.held).toEqual([]);
    expect(detail.messages).toHaveLength(2);
    expect(detail.messages[1]).toMatchObject({
      side: 'applicant',
      body: 'Synthetic reply: on Friday.',
      fromAddress: ada,
      unread: true,
    });
    expect(detail.messages[1]?.authorName).toContain('Ada');
    expect(await inbox(conversation)).toEqual([{ status: 'read', problem: null, wiped: true }]);
    expect((await t.applicantRead(id, conversation)).messages[1]).toMatchObject({
      byEmail: true,
      mine: true,
    });
    const events = await t.eventsOf<{ changes: object }>('grants.application.message_sent', id);
    expect(JSON.stringify(events)).toContain(detail.messages[1]?.id);
    expect(JSON.stringify(events)).not.toMatch(/Synthetic|example\.org/);
  });

  it('is the sender’s own, whoever the address was given to', async () => {
    const { id, conversation, ada, tom, addressOf } = await emailed();
    await arrives({ from: tom.email, to: addressOf(ada) });

    expect((await read(id, conversation)).messages[1]?.authorName).toContain('Tom');
  });

  it('brings its files, scanned, for both sides to download', async () => {
    const { id, conversation, ada, addressOf } = await emailed();
    await arrives({
      from: ada,
      to: addressOf(ada),
      attachments: [
        { name: 'accounts.pdf', bytes: pdf('Synthetic accounts') },
        { name: 'program.exe', bytes: Buffer.from('MZ synthetic') },
      ],
    });

    const files = (await read(id, conversation)).messages[1]?.files ?? [];
    expect(files.map(({ name, refusal }) => [name, refusal])).toEqual([
      ['accounts.pdf', null],
      ['program.exe', 'type_not_allowed'],
    ]);
    const fileId = files[0]?.file?.id ?? '';
    for (const response of [
      await t.send(t.managerA, 'GET', t.staffPath(id, `/${conversation}/files/${fileId}`)),
      await t.send(
        t.ann,
        'GET',
        t.mine(id, `/${conversation}/files/${fileId}`),
        undefined,
        'portal',
      ),
    ]) {
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.rawPayload.toString()).toContain('Synthetic accounts');
    }
    // The file belongs to its own conversation alone.
    const { id: other } = await t.staffStarted(id);
    expect(
      (await t.send(t.managerA, 'GET', t.staffPath(id, `/${other}/files/${fileId}`))).statusCode,
    ).toBe(404);
  });

  it('is kept once, however often the relay sends it', async () => {
    const { id, conversation, ada, addressOf } = await emailed();
    const reply = { from: ada, to: addressOf(ada), messageId: '<same@mail.example.org>' };
    await arrives(reply);
    await arrives(reply);

    expect((await read(id, conversation)).messages).toHaveLength(2);
    expect((await inbox(conversation)).map(({ status }) => status)).toEqual(['read', 'repeated']);
  });

  it('is kept beside a copy somebody dropped before it came, which nobody vouched for', async () => {
    const { id, conversation, ada, addressOf } = await emailed();
    const reply = { from: ada, to: addressOf(ada), messageId: `<${randomUUID()}@example.org>` };
    const [sender] = await t.rows<{ id: string }>('SELECT id FROM party.person WHERE email = $1', [
      ada,
    ]);
    await answer(
      t.upload(
        t.managerA,
        t.staffPath(id, `/${conversation}/email-files?personId=${sender?.id ?? ''}&words=new`),
        'Email.eml',
        emailOf({ ...reply, body: 'Synthetic: not what Ada wrote' }),
      ),
      201,
    );
    await arrives({ ...reply, body: 'Synthetic: what Ada wrote' });
    await arrives(reply);

    const { messages } = await read(id, conversation);
    expect(messages.slice(1).map(({ body, dropped }) => [body, dropped !== null])).toEqual([
      ['Synthetic: not what Ada wrote', true],
      ['Synthetic: what Ada wrote', false],
    ]);
    expect((await inbox(conversation)).map(({ status }) => status)).toEqual(['read', 'repeated']);
  });

  it('stays between them and staff in a conversation with one person', async () => {
    const { id, conversation, ada, tom, addressOf } = await emailed({ withTomAlone: true });
    await arrives({ from: tom.email, to: addressOf(tom.email) });
    // Ada works on the application, but this conversation is not with her.
    await arrives({ from: ada, to: addressOf(tom.email), body: 'Synthetic: sent on to me' });

    const detail = await read(id, conversation);
    expect(detail.messages).toHaveLength(2);
    expect(detail.held).toMatchObject([{ reason: 'other_sender', fromAddress: ada }]);
    expect((await t.applicantList(id)).conversations).toEqual([]);
  });
});

describe('an email staff must look at first', () => {
  const heldOf = async (reply: (to: string, ada: string) => Partial<Reply>) => {
    const { id, conversation, ada, tom, addressOf } = await emailed();
    const to = addressOf(ada);
    await arrives({ from: ada, to, ...reply(to, ada) });
    return { id, conversation, ada, tom, detail: await read(id, conversation) };
  };

  it.each([
    ['not_vouched', () => ({ vouched: false })],
    ['other_sender', () => ({ from: 'Ada at home <ada.home@example.net>' })],
    ['automatic_reply', () => ({ headers: ['Auto-Submitted: auto-replied'] })],
    ['empty', () => ({ body: `> ${REPLY_MARKER}\r\n> ${MESSAGE}` })],
  ] as const)('is held as %s, seen by staff and not the applicant', async (reason, reply) => {
    const { id, conversation, detail } = await heldOf(reply);

    expect(detail.messages).toHaveLength(1);
    expect(detail.held).toMatchObject([
      { reason, repliesFor: expect.stringContaining('Ada') as string },
    ]);
    expect(await t.staffList(id)).toMatchObject({ heldCount: 1 });
    expect(JSON.stringify(await t.applicantRead(id, conversation))).not.toMatch(/held|home/);
    const [event] = await t.eventsOf<{ changes: object }>('grants.application.email_held', id);
    expect(event?.changes).toMatchObject({ 'grants.message_email.held_for': { after: reason } });
  });

  it('is held when its sender has left the application', async () => {
    const { id, conversation, tom, addressOf } = await emailed();
    const to = addressOf(tom.email);
    await t.leaves(tom.personId);
    await arrives({ from: tom.email, to });

    expect((await read(id, conversation)).held).toMatchObject([{ reason: 'other_sender' }]);
  });

  it('is linked to whoever in the records sent it, and never to the team', async () => {
    const { conversation, ada, addressOf } = await emailed();
    const from = (who: string) => `${who}-${randomUUID()}@example.org`;
    const [known, here, gone] = [from('known'), from('here'), from('gone')];
    const outside = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { email: known }),
    );
    await colleagueOnTheTeam(here, 'active');
    await colleagueOnTheTeam(gone, 'removed');
    for (const sender of [known, here, gone]) await arrives({ from: sender, to: addressOf(ada) });

    expect(
      await t.rows(
        `SELECT e.from_address, p.person_id FROM grants.message_email e
           LEFT JOIN grants.message_email_party p ON p.email_id = e.id
          WHERE e.thread_id = $1 ORDER BY e.received_at, e.id`,
        [conversation],
      ),
    ).toEqual([
      { from_address: known, person_id: outside },
      { from_address: here, person_id: null },
      { from_address: gone, person_id: null },
    ]);
  });

  const decide = (detail: StaffConversationDetail, id: string, decision: 'add' | 'discard') =>
    t.send(t.managerA, 'PUT', t.staffPath(id, `/${detail.id}/emails/${detail.held[0]?.id ?? ''}`), {
      decision,
    });

  it('becomes the person’s message once staff add it, and is decided once', async () => {
    const { id, conversation, detail } = await heldOf(() => ({
      from: 'Ada at home <ada.home@example.net>',
      body: 'Synthetic: from my other address',
      attachments: [{ name: 'letter.pdf', bytes: pdf('Synthetic letter') }],
    }));
    const added = await answer<StaffConversationDetail>(decide(detail, id, 'add'));

    expect(added.held).toEqual([]);
    expect(added.messages[1]).toMatchObject({
      side: 'applicant',
      body: 'Synthetic: from my other address',
      fromAddress: 'ada.home@example.net',
      files: [{ name: 'letter.pdf', refusal: null }],
    });
    expect((await t.applicantRead(id, conversation)).messages).toHaveLength(2);
    const again = await decide(detail, id, 'discard');
    expect(again.statusCode).toBe(409);
    expect(again.json<Problem>().detail).toContain('somebody else');
  });

  it('leaves no words or files once staff set it aside, only that it came', async () => {
    const { id, conversation, detail } = await heldOf(() => ({
      vouched: false,
      body: 'Synthetic: junk',
      attachments: [{ name: 'junk.pdf', bytes: pdf('Synthetic junk') }],
    }));
    const fileId = detail.held[0]?.files[0]?.file?.id ?? '';
    const left = await answer<StaffConversationDetail>(decide(detail, id, 'discard'));

    expect(left).toMatchObject({ held: [], heldCount: 0, messageCount: 1 });
    expect(
      await t.rows(
        `SELECT e.state, e.body, count(f.id)::int AS files FROM grants.message_email e
           LEFT JOIN grants.message_email_file f ON f.email_id = e.id
          WHERE e.thread_id = $1 GROUP BY e.id`,
        [conversation],
      ),
    ).toEqual([{ state: 'discarded', body: null, files: 0 }]);
    expectLooksMissing(
      await t.send(t.managerA, 'GET', t.staffPath(id, `/${conversation}/files/${fileId}`)),
      await t.send(t.managerA, 'GET', t.staffPath(id, `/${conversation}/files/${randomUUID()}`)),
    );
    const [event] = await t.eventsOf<{ changes: object }>(
      'grants.application.held_email_decided',
      id,
    );
    expect(event?.changes).toMatchObject({
      'grants.message_email.state': { before: 'waiting', after: 'discarded' },
    });
  });
});

describe('the relay’s route', () => {
  it('answers every address alike, and refuses a wrong secret', async () => {
    const { conversation, ada, addressOf } = await emailed();
    const to = addressOf(ada);
    const message = emailOf({ from: ada, to });

    expect((await post(to, message, 'wrong')).statusCode).toBe(401);
    for (const recipient of [
      `records+${'a'.repeat(32)}@log.example.org`,
      to.replace('log.example.org', 'other.example.org'),
      'nobody@log.example.org',
    ]) {
      const response = await post(recipient, message);
      expect([response.statusCode, response.body]).toEqual([202, '']);
    }
    expect(await inbox(conversation)).toEqual([]);
  });

  it('refuses what is not an email, and keeps none of it', async () => {
    const { id, conversation, ada, addressOf } = await emailed();
    const to = addressOf(ada);
    expect((await post(to, Buffer.from('not an email'))).statusCode).toBe(202);
    await readReplies();

    expect(await inbox(conversation)).toEqual([
      { status: 'refused', problem: 'unreadable', wiped: true },
    ]);
    expect((await read(id, conversation)).messages).toHaveLength(1);
  });

  it('gives another tenant’s job nothing to read', async () => {
    const { id, conversation, ada, addressOf } = await emailed();
    expect(
      (await post(addressOf(ada), emailOf({ from: ada, to: addressOf(ada) }))).statusCode,
    ).toBe(202);
    await readReplies(t.tenantB.id);
    expect((await inbox(conversation)).map(({ status }) => status)).toEqual(['waiting']);

    await readReplies();
    expect((await read(id, conversation)).messages).toHaveLength(2);
  });

  it('refuses a reply to somebody since erased', async () => {
    const { id, conversation, ada, tom, addressOf } = await emailed();
    const to = addressOf(tom.email);
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query(
        `UPDATE party.person SET given_name = NULL, family_name = NULL, phone = NULL,
                user_id = NULL, email = id::text || '@erased.invalid' WHERE id = $1`,
        [tom.personId],
      );
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [tom.personId]);
    });
    await arrives({ from: ada, to });

    expect(await inbox(conversation)).toEqual([
      { status: 'refused', problem: 'erased', wiped: true },
    ]);
    expect((await read(id, conversation)).messages).toHaveLength(1);
  });
});

describe('an email staff copy to the mail log (ADR 0062)', () => {
  it('is filed with its attachment, which nothing then sweeps away', async () => {
    const { email: ada } = await t.submitted();
    const staff = `synthetic-${randomUUID()}@funder.example.org`;
    const token = randomBytes(8)
      .toString('hex')
      .replace(/[0189]/g, 'z');
    const messageId = `<${randomUUID()}@mail.example.org>`;
    // Copied in on it, and since gone from the team.
    const gone = `synthetic-${randomUUID()}@funder.example.org`;
    const left = await colleagueOnTheTeam(gone, 'removed');
    await asMigratorIn(t.tenantA.id, async (client) => {
      const { membershipId } = t.managerA;
      const { rowCount } = await client.query(
        `UPDATE party.person SET email = $1
          WHERE user_id = (SELECT user_id FROM app.membership WHERE id = $2)`,
        [staff, membershipId],
      );
      if (rowCount === 0) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO party.party (tenant_id, kind) VALUES ($1, 'person') RETURNING id`,
          [t.tenantA.id],
        );
        await client.query(
          `INSERT INTO party.person (tenant_id, id, given_name, email, user_id)
           SELECT $1, $2, 'Synthetic', $3, user_id FROM app.membership WHERE id = $4`,
          [t.tenantA.id, rows[0]?.id, staff, membershipId],
        );
      }
      // Somebody has filed a copy of it by hand already, which does not stand in for this one.
      await client.query(
        `INSERT INTO crm.logged_email
           (tenant_id, logged_by, direction, source, message_id, subject, sent_at, from_address, body)
         VALUES ($1, $2, 'sent', 'dropped', $3, 'Synthetic', now(), $4, 'Synthetic.')`,
        [t.tenantA.id, membershipId, messageId, staff],
      );
      await client.query(
        `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by)
         VALUES ($1, 'crm', true, $2)
         ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = true`,
        [t.tenantA.id, membershipId],
      );
      await client.query(
        `INSERT INTO crm.mail_log_address (tenant_id, token, created_by, updated_by)
         VALUES ($1, $2, $3, $3)`,
        [t.tenantA.id, token, membershipId],
      );
    });
    const response = await post(
      `records+${token}@log.example.org`,
      emailOf({
        from: staff,
        to: `${ada}, ${gone}`,
        messageId,
        attachments: [{ name: 'letter.pdf', bytes: pdf('Synthetic letter') }],
      }),
    );
    expect(response.statusCode).toBe(202);

    const job = mailLogJob({ files, domain: 'log.example.org' });
    await withTenant(t.worker, trustedTenantId(t.tenantA.id), (trx) =>
      job.handler(trx, {
        id: randomUUID(),
        data: { slot: randomUUID() },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
        recordsFailure: (_, error) => failures.push(error),
      }),
    );

    expect(failures).toEqual([]);
    expect(
      await t.rows(
        `SELECT i.status, i.problem, l.name, l.refusal, f.linked_at IS NOT NULL AS linked
           FROM crm.mail_inbox i
           LEFT JOIN crm.logged_email_file l ON l.email_id = i.logged_email_id
           LEFT JOIN app.file f ON f.id = l.file_id`,
      ),
    ).toEqual([
      { status: 'logged', problem: null, name: 'letter.pdf', refusal: null, linked: true },
    ]);
    const parties = await t.rows<{ party_id: string; role: string }>(
      `SELECT p.party_id, p.role FROM crm.logged_email_party p
         JOIN crm.mail_inbox i ON i.logged_email_id = p.email_id`,
    );
    expect(parties.map(({ role }) => role)).toContain('to');
    expect(parties.map(({ party_id: id }) => id)).not.toContain(left);
  });
});

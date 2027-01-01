// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails a member drops into Fairfold (ADR 0110), against the test database,
// storage and scanner: that reading one keeps nothing; that filing it puts it
// on the records and grants chosen, once, with its attachments checked; that
// it goes into a conversation only as somebody who works on the application;
// and that everything kept says it was dropped, and by whom.

import { randomUUID } from 'node:crypto';

import type { EmailPreview, LoggedEmail, MailLogSettings } from '@pixel-scientists/crm/contracts';
import { crmErasure, crmSubjectData } from '@pixel-scientists/crm/server';
import { withTenant, type Transaction } from '@pixel-scientists/db';
import type {
  ConversationEmail,
  StaffConversationDetail,
} from '@pixel-scientists/grants/contracts';
import { grantsErasure, grantsSubjectData } from '@pixel-scientists/grants/server';
import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { addErasureRequest } from '../../../packages/db/test/erasure/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, type TestTenant } from '../../../packages/db/test/tenants.ts';
import { Secret } from '../src/config.ts';
import { outlookMessage } from '../src/email/inbound/outlook-fixture.ts';
import { linkSubjects, runErasure } from '../src/platform/erasure/registry.ts';
import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, savingFrom } from './opened-at.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 60_000 });

const files = createFileService(loadFileSettings(process.env));

let t: MessagesApi;
let managerB: Member;

beforeAll(async () => {
  t = await startMessagesApi(
    '41547',
    (database) => ({
      database,
      settings: {
        crm: undefined,
        marketing: undefined,
        forms: undefined,
        assure: { registryKeys: {}, sanctionsListUrl: undefined },
        mailLog: {
          secret: new Secret('synthetic-relay-secret-0123456789abcdef'), // gitleaks:allow
          domain: 'log.example.org',
          localPart: 'records',
          authservId: 'mx.fairfold.test',
        },
      },
    }),
    files,
  );
  await Promise.all([switchModule(t.tenantA, 'crm'), switchModule(t.tenantB, 'crm')]);
  managerB = await addMember(t.tenantB, 'console', 'programme_manager');
}, 60_000);

afterAll(async () => {
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

interface Email {
  readonly from: string;
  readonly to?: string;
  readonly subject?: string;
  readonly body?: string;
  readonly date?: string | null;
  /** Null for an email with none, as one pasted in has. */
  readonly messageId?: string | null;
  readonly attachments?: readonly { readonly name: string; readonly bytes: Buffer }[];
}

/** An email saved to a file. Nothing in it is vouched for. */
function eml(email: Email): Buffer {
  const boundary = 'synthetic-boundary';
  const text = ['Content-Type: text/plain; charset=utf-8', '', email.body ?? 'On Friday.'];
  const attached = email.attachments ?? [];
  const date = email.date === undefined ? 'Tue, 06 Oct 2026 09:15:00 +0100' : email.date;
  return Buffer.from(
    [
      `From: ${email.from}`,
      `To: ${email.to ?? 'grants@funder.example.org'}`,
      `Subject: ${email.subject ?? 'The roof'}`,
      ...(date === null ? [] : [`Date: ${date}`]),
      ...(email.messageId === null
        ? []
        : [`Message-ID: ${email.messageId ?? `<${randomUUID()}@mail.example.org>`}`]),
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
    ].join('\r\n'),
    'utf8',
  );
}

const pdf = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** The EICAR test string as an object in a PDF, from parts so that no file on disk holds it. */
const infected = () => {
  const eicar = [
    'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
    'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!',
    '$H+H*',
  ].join('');
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n2 0 obj\n<< /Length ${eicar.length} >>\n` +
      `stream\n${eicar}\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'latin1',
  );
};

const person = (change: Record<string, unknown> = {}, tenant: TestTenant = t.tenantA) =>
  asMigratorIn(tenant.id, (client) => addPerson(client, tenant, change));
const organisation = (name: string) =>
  asMigratorIn(t.tenantA.id, (client) => addOrganisation(client, t.tenantA, { name }));

const READ = '/console/crm/read-email-files';
const preview = (bytes: Buffer, member: Member = t.managerA) =>
  answer<EmailPreview>(t.upload(member, READ, 'Email.eml', bytes));
const fileOn = (
  bytes: Buffer,
  on: { readonly partyIds?: readonly string[]; readonly applicationIds?: readonly string[] },
  member: Member = t.managerA,
  key?: string,
) => {
  const query = new URLSearchParams();
  if (on.partyIds !== undefined) query.set('partyIds', on.partyIds.join(','));
  if (on.applicationIds !== undefined) query.set('applicationIds', on.applicationIds.join(','));
  return t.upload(member, `/console/crm/email-files?${query.toString()}`, 'Email.eml', bytes, key);
};
const filed = (...input: Parameters<typeof fileOn>) => answer<LoggedEmail>(fileOn(...input), 201);

const kept = (messageId: string) =>
  t.rows<{ id: string; source: string }>(
    'SELECT id, source FROM crm.logged_email WHERE message_id = $1',
    [messageId],
  );

describe('reading an email dropped on a record', () => {
  it('says who it is between and what it is about, and keeps nothing', async () => {
    const { id, email: ada } = await t.submitted();
    const messageId = `<${randomUUID()}@mail.example.org>`;
    const read = await preview(
      eml({
        from: `Ada <${ada}>`,
        to: 'stranger@elsewhere.example.org',
        subject: 'Synthetic: the roof',
        body: `See https://fairfold.example.org/submissions/${id}`,
        messageId,
        attachments: [{ name: 'Survey.pdf', bytes: pdf('Synthetic survey') }],
      }),
    );

    expect(read).toMatchObject({
      subject: 'Synthetic: the roof',
      sentAt: '2026-10-06T08:15:00.000Z',
      direction: 'received',
      from: { name: 'Ada', address: ada },
      files: [{ name: 'Survey.pdf' }],
      notInRecords: ['stranger@elsewhere.example.org'],
      filedAs: null,
    });
    expect(read.parties.map(({ kind, role }) => [kind, role])).toEqual([
      ['organisation', 'organisation'],
      ['person', 'from'],
    ]);
    expect(read.grants).toMatchObject([{ applicationId: id, matchedBy: 'link' }]);
    expect(await kept(messageId)).toEqual([]);
  });

  it('reads what Outlook saves', async () => {
    const id = await person({ given_name: 'Mo', email: 'mo-outlook@example.org' });
    const read = await preview(
      Buffer.from(
        outlookMessage({
          properties: {
            0x0037: 'Synthetic: from Outlook',
            0x0042: 'Mo',
            0x5d02: 'mo-outlook@example.org',
            0x1000: 'Synthetic words from Outlook',
          },
          recipients: [{ 0x0c15: 1, 0x3001: 'Grants', 0x39fe: 'grants@funder.example.org' }],
        }),
      ),
    );
    expect(read).toMatchObject({
      subject: 'Synthetic: from Outlook',
      body: 'Synthetic words from Outlook',
      parties: [{ id, role: 'from' }],
    });
  });

  it('reads one with characters the database does not take', async () => {
    const { id, email: ada } = await t.submitted();
    const file = eml({
      from: `A\0da <${ada}>`,
      to: 'mo\0@example.org',
      subject: 'Synthetic\0 subject',
      body: 'Synthetic\0 words',
    });
    const read = await preview(file);
    const inConversation = await answer<ConversationEmail>(readFor(id, file));
    for (const said of [read, inConversation])
      expect(JSON.stringify(said)).not.toContain('\\u0000');
    expect(read.parties.some(({ role }) => role === 'from')).toBe(true);
    await filed(file, { applicationIds: [id] });
    await answer(startFrom(id, inConversation.personId ?? '', 'person', file), 201);
  });

  it('refuses a file that is not an email, and an email nobody sent', async () => {
    for (const [bytes, words] of [
      [pdf('Synthetic'), 'could not be read as an email'],
      [Buffer.from('Subject: Synthetic draft\r\n\r\nWords\r\n'), 'does not say who sent it'],
    ] as const) {
      const response = await t.upload(t.managerA, READ, 'Email.eml', bytes);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json<Problem>().detail).toContain(words);
    }
  });
});

describe('a change from a copy that is out of date', () => {
  it('is refused for the grants an email is on, though one was only taken off', async () => {
    const [{ id: first }, { id: second }] = [await t.submitted(), await t.submitted()];
    const { id } = await filed(eml({ from: 'else@example.org' }), { applicationIds: [first] });
    const path = `/console/crm/emails/${id}`;
    const read = () => answer<LoggedEmail>(t.send(t.managerA, 'GET', path));
    const save = savingFrom(t, t.managerA, `${path}/grants`);
    await expectChecksItsCopy<LoggedEmail>({
      read,
      at: ({ grantsUpdatedAt }) => grantsUpdatedAt,
      save: (openedAt, turn) => save({ applicationIds: turn === 1 ? [] : [second] }, openedAt),
    });
  });

  it('is refused for the logging address, so switching it off twice never switches it on', async () => {
    const path = '/console/crm/mail-log';
    const read = () => answer<MailLogSettings>(t.send(t.adminA, 'GET', path));
    expect((await read()).updatedAt).toBeNull();
    const save = savingFrom(t, t.adminA, path);
    await answer(save({ enabled: true, newAddress: true }, undefined));
    await expectChecksItsCopy<MailLogSettings>({
      read,
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) => save({ enabled: turn !== 1, newAddress: false }, openedAt),
    });
  });
});

describe('filing an email', () => {
  it('puts it on the person, marked as dropped, with its attachment linked for good', async () => {
    const ada = await person({ given_name: 'Ada', email: `ada-${randomUUID()}@example.org` });
    const messageId = `<${randomUUID()}@mail.example.org>`;
    const email = await filed(
      eml({
        from: 'Somebody <else@example.org>',
        messageId,
        attachments: [{ name: 'letter.pdf', bytes: pdf('Synthetic letter') }],
      }),
      { partyIds: [ada] },
    );

    expect(email).toMatchObject({
      source: 'dropped',
      parties: [{ id: ada, role: 'chosen' }],
      files: [{ name: 'letter.pdf', refusal: null }],
    });
    expect(
      await t.rows(
        `SELECT l.logged_by, f.linked_at IS NOT NULL AS linked, i.summary, i.recorded_by
           FROM crm.logged_email l
           JOIN crm.logged_email_file a ON a.email_id = l.id
           JOIN app.file f ON f.id = a.file_id
           JOIN crm.interaction i ON i.logged_email_id = l.id
          WHERE l.message_id = $1`,
        [messageId],
      ),
    ).toEqual([
      {
        logged_by: t.managerA.membershipId,
        linked: true,
        summary: 'The roof',
        recorded_by: t.managerA.membershipId,
      },
    ]);
  });

  it('puts an email filed on a grant on its applicant too', async () => {
    const { id } = await t.submitted();
    const email = await filed(eml({ from: 'else@example.org' }), { applicationIds: [id] });

    expect(email.grants).toEqual([
      expect.objectContaining({ applicationId: id, matchedBy: 'staff' }) as unknown,
    ]);
    const [applicant] = await t.rows<{ party: string }>(
      `SELECT coalesce(organisation_id, applicant_person_id)::text AS party
         FROM grants.application WHERE id = $1`,
      [id],
    );
    expect(email.parties.map((party) => party.id)).toEqual([applicant?.party]);
  });

  it('links everybody in it, and puts it only on the timelines it is for', async () => {
    const on = `${randomUUID()}.example.org`;
    const [ada, bo, cy, trust, farm] = await Promise.all([
      person({ given_name: 'Ada', email: `ada@${on}` }),
      person({ given_name: 'Bo', email: `bo@${on}` }),
      person({ given_name: 'Cy', email: `cy@${on}` }),
      organisation('Synthetic Trust'),
      organisation('Synthetic Farm'),
    ]);
    await asMigratorIn(t.tenantA.id, async (client) => {
      for (const [subject, object] of [
        [ada, trust],
        [bo, farm],
      ]) {
        await client.query(
          `INSERT INTO party.relationship
             (tenant_id, type, subject_id, subject_kind, object_id, object_kind)
           VALUES ($1, 'contact_for', $2, 'person', $3, 'organisation')`,
          [t.tenantA.id, subject, object],
        );
      }
    });
    const file = eml({
      from: `ada@${on}`,
      to: `grants@funder.example.org, bo@${on}`,
      body: `On Friday.\n\nFrom: Cy <cy@${on}>\nSent: Monday\nTo: Ada\n\nWhen?`,
    });
    const read = await preview(file);
    expect(new Map(read.parties.map(({ id, about }) => [id, about]))).toEqual(
      new Map([
        [ada, true],
        [bo, false],
        [cy, false],
        [trust, true],
        [farm, false],
      ]),
    );

    const email = await filed(file, { partyIds: [trust] });
    expect(email.parties.map(({ id }) => id).sort()).toEqual([ada, bo, cy, trust].sort());
    const timelines = async () =>
      (
        await t.rows<{ party_id: string }>(
          'SELECT party_id FROM crm.interaction WHERE logged_email_id = $1',
          [email.id],
        )
      )
        .map((row) => row.party_id)
        .sort();
    expect(await timelines()).toEqual([ada, trust].sort());
    // Chosen later, somebody it named already gains it on their timeline.
    await filed(file, { partyIds: [bo] });
    expect(await timelines()).toEqual([ada, bo, trust].sort());
  });

  it('keeps one copy, adding the records it lacked', async () => {
    const [first, second] = await Promise.all([
      person({ given_name: 'Ada' }),
      organisation('Synthetic Allotments'),
    ]);
    const messageId = `<${randomUUID()}@mail.example.org>`;
    const file = eml({ from: 'else@example.org', messageId });
    const one = await filed(file, { partyIds: [first] });
    expect((await preview(file)).filedAs).toBe(one.id);
    const two = await filed(file, { partyIds: [first, second] });

    expect(two.id).toBe(one.id);
    expect(two.parties.map(({ id }) => id).sort()).toEqual([first, second].sort());
    expect(await kept(messageId)).toHaveLength(1);
    expect(
      await t.rows('SELECT party_id FROM crm.interaction WHERE logged_email_id = $1', [one.id]),
    ).toHaveLength(2);
  });

  it('knows an email with no Message-ID by who sent it, when, and what it says', async () => {
    const ada = await person({ given_name: 'Ada' });
    const from = `synthetic-${randomUUID()}@example.org`;
    const pasted = (change: Partial<Email> = {}) => eml({ from, messageId: null, ...change });
    const first = await filed(pasted(), { partyIds: [ada] });
    expect((await preview(pasted())).filedAs).toBe(first.id);
    expect((await filed(pasted(), { partyIds: [ada] })).id).toBe(first.id);

    const others = [
      pasted({ body: 'On Monday.' }),
      pasted({ date: 'Wed, 07 Oct 2026 09:15:00 +0100' }),
      pasted({ subject: 'The wall' }),
      eml({ from }),
    ];
    for (const other of others) expect((await preview(other)).filedAs).toBeNull();
    const undated = await filed(pasted({ date: null, body: 'No date.' }), { partyIds: [ada] });
    expect((await preview(pasted({ date: null, body: 'No date.' }))).filedAs).toBe(undated.id);
  });

  it('keeps one copy when two people drop it at once, and repeats an answer sent twice', async () => {
    const ada = await person({ given_name: 'Ada' });
    const messageId = `<${randomUUID()}@mail.example.org>`;
    const file = eml({ from: 'else@example.org', messageId });
    const both = await Promise.all([
      filed(file, { partyIds: [ada] }),
      filed(file, { partyIds: [ada] }),
    ]);
    expect(both[0].id).toBe(both[1].id);
    expect(await kept(messageId)).toHaveLength(1);

    const key = randomUUID();
    const other = eml({ from: 'else@example.org' });
    const first = await filed(other, { partyIds: [ada] }, t.managerA, key);
    const again = await filed(other, { partyIds: [ada] }, t.managerA, key);
    expect(again).toEqual(first);
  });

  it('lists an attachment that failed the checks, and stores none of it', async () => {
    const ada = await person({ given_name: 'Ada' });
    const email = await filed(
      eml({
        from: 'else@example.org',
        attachments: [
          { name: 'bad.pdf', bytes: infected() },
          { name: 'good.pdf', bytes: pdf('Synthetic good') },
        ],
      }),
      { partyIds: [ada] },
    );
    expect(email.files).toMatchObject([
      { name: 'bad.pdf', refusal: 'infected' },
      { name: 'good.pdf', refusal: null },
    ]);
    expect(
      await t.rows(
        'SELECT name FROM crm.logged_email_file WHERE email_id = $1 AND file_id IS NOT NULL',
        [email.id],
      ),
    ).toEqual([{ name: 'good.pdf' }]);
  });

  it('refuses no records, somebody unknown and another tenant’s records', async () => {
    const theirs = await person({ given_name: 'Synthetic' }, t.tenantB);
    const messageId = `<${randomUUID()}@mail.example.org>`;
    const file = eml({ from: 'else@example.org', messageId });
    for (const partyIds of [undefined, ['not-an-id'], [randomUUID()], [theirs]]) {
      const response = await fileOn(file, partyIds === undefined ? {} : { partyIds });
      expect(response.statusCode, response.body).toBe(400);
    }
    const { id } = await t.submitted();
    const across = await fileOn(file, { applicationIds: [id] }, managerB);
    expect(across.statusCode, across.body).toBe(400);
    expect(await kept(messageId)).toEqual([]);
  });

  it('is for members who may change records, with the tool on', async () => {
    const reviewer = await addMember(t.tenantA, 'console', 'reviewer');
    const file = eml({ from: 'else@example.org' });
    expect((await t.upload(reviewer, READ, 'Email.eml', file)).statusCode).toBe(403);
    expect((await fileOn(file, { partyIds: [randomUUID()] }, reviewer)).statusCode).toBe(403);
    expect((await t.upload(undefined, READ, 'Email.eml', file)).statusCode).toBe(401);
  });
});

const readFor = (id: string, bytes: Buffer, member: Member = t.managerA) =>
  t.upload(member, `/console/submissions/${id}/read-email-files`, 'Email.eml', bytes);
const addTo = (
  id: string,
  conversation: string,
  personId: string,
  bytes: Buffer,
  member: Member = t.managerA,
  words = 'new',
) =>
  t.upload(
    member,
    t.staffPath(id, `/${conversation}/email-files?personId=${personId}&words=${words}`),
    'Email.eml',
    bytes,
  );
const startFrom = (id: string, personId: string, audience: string, bytes: Buffer) =>
  t.upload(
    t.managerA,
    `/console/submissions/${id}/email-files?personId=${personId}&words=new&with=${audience}`,
    'Email.eml',
    bytes,
  );

describe('an email dropped on a conversation', () => {
  it('becomes its writer’s message, saying who added it, which the portal shows', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    const file = eml({
      from: `Tom <${tom.email}>`,
      body: 'Synthetic words from Tom',
      attachments: [{ name: 'Quote.pdf', bytes: pdf('Synthetic quote') }],
    });
    expect(await answer<ConversationEmail>(readFor(id, file))).toMatchObject({
      fromAddress: tom.email,
      fromTeam: false,
      body: 'Synthetic words from Tom',
      files: [{ name: 'Quote.pdf' }],
      personId: tom.personId,
      alreadyIn: null,
    });

    const detail = await answer<StaffConversationDetail>(
      addTo(id, conversation, tom.personId, file),
      201,
    );
    expect(detail.held).toEqual([]);
    expect(detail.messages[1]).toMatchObject({
      side: 'applicant',
      authorName: 'Tom',
      body: 'Synthetic words from Tom',
      fromAddress: tom.email,
      dropped: { emailedAt: '2026-10-06T08:15:00.000Z' },
      files: [{ name: 'Quote.pdf', refusal: null }],
    });
    expect(
      (await t.applicantRead(id, conversation, tom.member)).messages.find(
        ({ body }) => body === 'Synthetic words from Tom',
      ),
    ).toMatchObject({ addedByFunder: '2026-10-06T08:15:00.000Z' });
    const [event] = await t.eventsOf<{ changes: object }>('grants.application.email_added', id);
    expect(event?.changes).toMatchObject({ 'grants.message_email.held_for': { after: 'dropped' } });

    const again = await addTo(id, conversation, tom.personId, file);
    expect(again.statusCode).toBe(409);
    expect((await answer<ConversationEmail>(readFor(id, file))).alreadyIn).toBe(conversation);
  });

  it('is known the second time with no Message-ID, whichever of its words were kept', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    const pasted = (change: Partial<Email>) => eml({ from: tom.email, messageId: null, ...change });
    const quoted = 'Yes.\n\n-----Original Message-----\nFrom: Mia\nSent: Monday\nTo: Bo\n\nOr not?';
    for (const [file, words] of [
      [pasted({ body: 'Synthetic: on Friday' }), 'new'],
      [pasted({ body: quoted }), 'all'],
      [pasted({ body: 'Synthetic: no date', date: null }), 'new'],
    ] as const) {
      const add = () => addTo(id, conversation, tom.personId, file, t.managerA, words);
      expect((await answer<ConversationEmail>(readFor(id, file))).alreadyIn).toBeNull();
      await answer(add(), 201);
      expect((await add()).statusCode).toBe(409);
      expect((await answer<ConversationEmail>(readFor(id, file))).alreadyIn).toBe(conversation);
    }
    await answer(
      addTo(id, conversation, tom.personId, pasted({ body: 'Synthetic: on Monday' })),
      201,
    );
  });

  it('leaves out the earlier emails under it, unless the member keeps them', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    const quoted =
      '\n\n-----Original Message-----\nFrom: Mia\nSent: Monday\nTo: Bo\n\nNo more money.';
    const body = `Synthetic words from Tom${quoted}`;
    const file = eml({ from: tom.email, body });
    const read = await answer<ConversationEmail>(readFor(id, file));
    expect(read.body).toBe('Synthetic words from Tom');
    expect(read.whole).toContain('No more money.');

    const cut = await answer<StaffConversationDetail>(
      addTo(id, conversation, tom.personId, file),
      201,
    );
    expect(cut.messages.at(-1)?.body).toBe('Synthetic words from Tom');
    const whole = await answer<StaffConversationDetail>(
      addTo(id, conversation, tom.personId, eml({ from: tom.email, body }), t.managerA, 'all'),
      201,
    );
    expect(whole.messages.at(-1)?.body).toBe(read.whole);
  });

  it('is read already by whoever adds it, unless something was waiting before', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    const add = () =>
      answer<StaffConversationDetail>(
        addTo(id, conversation, tom.personId, eml({ from: tom.email })),
        201,
      );
    expect((await add()).unreadCount).toBe(0);
    await answer(t.sendApplicant(id, conversation), 201);
    expect((await add()).unreadCount).toBe(2);
  });

  it('shows its people the address it came from, where that is not its writer’s own', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    for (const from of [tom.email, 'finance@example.org']) {
      await answer(addTo(id, conversation, tom.personId, eml({ from })), 201);
    }
    const { messages } = await t.applicantRead(id, conversation, tom.member);
    expect(messages.map(({ fromOtherAddress }) => fromOtherAddress)).toEqual([
      null,
      null,
      'finance@example.org',
    ]);
  });

  it('starts a conversation, with everyone or with its writer alone', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const file = () => eml({ from: tom.email, subject: 'Synthetic: a quiet word' });
    const alone = await answer<StaffConversationDetail>(
      startFrom(id, tom.personId, 'person', file()),
      201,
    );
    expect(alone).toMatchObject({ subject: 'Synthetic: a quiet word', messageCount: 1 });
    expect(alone.messages[0]?.unread).toBe(false);
    expect((await t.applicantList(id)).conversations).toEqual([]);
    expect((await t.applicantList(id, tom.member)).conversations).toHaveLength(1);

    const again = file();
    await answer(startFrom(id, tom.personId, 'everyone', again), 201);
    expect((await startFrom(id, tom.personId, 'everyone', again)).statusCode).toBe(409);
    expect((await t.applicantList(id)).conversations).toHaveLength(1);
  });

  it('refuses a writer who is not in it, one the team sent and another tenant', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id, { personId: tom.personId });
    const everyone = await t.staffStarted(id);
    const stranger = await person({ given_name: 'Stranger' });
    const [ada] = await t.rows<{ id: string }>('SELECT id FROM party.person WHERE user_id = $1', [
      t.ann.userId,
    ]);
    const file = eml({ from: tom.email });
    expect((await addTo(id, conversation, ada?.id ?? '', file)).statusCode).toBe(409);
    expect((await addTo(id, everyone.id, stranger, file)).statusCode).toBe(409);

    const staff = `synthetic-${randomUUID()}@funder.example.org`;
    await t.personOf(t.managerA, 'Synthetic', staff);
    const [own] = await t.rows<{ email: string }>(
      'SELECT email FROM party.person WHERE user_id = $1',
      [t.managerA.userId],
    );
    if (own === undefined) await person({ user_id: t.managerA.userId, email: staff });
    const sent = eml({ from: staff, to: tom.email });
    expect(await answer<ConversationEmail>(readFor(id, sent))).toMatchObject({ fromTeam: true });
    expect((await addTo(id, everyone.id, tom.personId, sent)).statusCode).toBe(409);

    expectLooksMissing(
      await readFor(id, file, managerB),
      await readFor(randomUUID(), file, managerB),
    );
    expect((await t.staffRead(id, everyone.id)).messageCount).toBe(1);
  });
});

describe('somebody else in a kept email', () => {
  const contributions = [partyErasure, crmErasure, grantsErasure];

  const asWorker = <T>(work: (tx: Transaction<unknown>) => Promise<T>) =>
    withTenant(t.worker, trustedTenantId(t.tenantA.id), work);
  /** Everything the two tools would export about the person, as text. */
  const exported = (id: string) =>
    asWorker(async (tx) =>
      JSON.stringify([
        await crmSubjectData.subjectData(tx, id),
        await grantsSubjectData.subjectData(tx, id),
      ]),
    );
  const erased = async (id: string) => {
    await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, t.managerA.membershipId, id),
    );
    await asWorker(async (tx) => {
      const subjects = (await partyErasureTarget(tx, id))?.subjects ?? [];
      await linkSubjects(tx, contributions, subjects);
      await runErasure(tx, contributions, subjects);
    });
  };
  const address = () => `synthetic-${randomUUID()}@example.org`;
  /** Somebody who had a role on the team until they left, by the record that holds their address. */
  const formerColleague = async (email: string) => {
    const officer = await addMember(t.tenantA, 'console', 'programme_manager');
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE app.membership SET status = 'removed' WHERE id = $1", [
        officer.membershipId,
      ]),
    );
    return person({ given_name: 'Left', user_id: officer.userId, email });
  };

  it('is reached on a record, though they were added to the records after it was kept', async () => {
    const ada = await person({ given_name: 'Ada' });
    const [sender, copied] = [address(), address()];
    const secret = `Synthetic ${randomUUID()}`;
    const one = await filed(eml({ from: sender, body: secret }), { partyIds: [ada] });
    const two = await filed(eml({ from: address(), to: copied, body: secret }), {
      partyIds: [ada],
    });
    const wordsOf = (id: string) =>
      t.rows<{ body: string }>('SELECT body FROM crm.logged_email WHERE id = $1', [id]);

    for (const [email, theirs, id] of [
      ['from', sender, one.id],
      ['to', copied, two.id],
    ] as const) {
      const later = await person({ given_name: 'Later', email: theirs });
      expect(await exported(later), email).toContain(secret);
      await erased(later);
      expect(await wordsOf(id), email).toEqual([{ body: 'erased' }]);
    }
    const stranger = await person({ given_name: 'Stranger', email: address() });
    expect(await exported(stranger)).not.toContain(secret);
  });

  it('is left as it was where they worked for the funder and have left', async () => {
    const ada = await person({ given_name: 'Ada' });
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    const work = address();
    const words = `Synthetic ${randomUUID()}`;
    // Kept before anybody had the address, as an email from before the team used Fairfold is.
    const kept = await Promise.all(
      [{ from: work }, { from: address(), to: work }].map((ends) =>
        filed(eml({ ...ends, body: words }), { partyIds: [ada] }),
      ),
    );
    await answer(addTo(id, conversation, tom.personId, eml({ from: work, body: words })), 201);

    const left = await formerColleague(work);
    // The same colleague, entered a second time as a contact with no account.
    const again = await person({ given_name: 'Left', email: work });

    for (const former of [again, left]) {
      expect(await exported(former)).not.toContain(words);
      await erased(former);
    }
    expect(
      await t.rows('SELECT DISTINCT body, erased_at FROM crm.logged_email WHERE id = ANY ($1)', [
        kept.map((email) => email.id),
      ]),
    ).toEqual([{ body: words, erased_at: null }]);
    const { messages } = await t.staffRead(id, conversation);
    expect(messages.at(-1)).toMatchObject({ body: words, fromAddress: work });
  });

  it('is not a contact where it is kept after they left the funder', async () => {
    const [work, theirs] = [address(), address()];
    const words = `Synthetic ${randomUUID()}`;
    const ada = await person({ given_name: 'Ada', email: theirs });
    const left = await formerColleague(work);
    const again = await person({ given_name: 'Left', email: work });
    const wrote = eml({ from: work, to: theirs, body: words });
    const received = eml({ from: theirs, to: work, body: words });

    expect(await preview(wrote)).toMatchObject({
      direction: 'sent',
      parties: [{ id: ada, role: 'to', about: true }],
      notInRecords: [],
    });
    const kept = [
      await filed(wrote, { partyIds: [ada] }),
      await filed(received, { partyIds: [ada] }),
    ];
    expect(kept.map(({ direction, parties }) => [direction, parties.map(({ id }) => id)])).toEqual([
      ['sent', [ada]],
      ['received', [ada]],
    ]);

    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    expect((await addTo(id, conversation, tom.personId, wrote)).statusCode).toBe(409);

    await erased(again);
    await erased(left);
    expect(
      await t.rows('SELECT DISTINCT body FROM crm.logged_email WHERE id = ANY ($1)', [
        kept.map((email) => email.id),
      ]),
    ).toEqual([{ body: words }]);
  });

  it.each(['speak for an organisation', 'have applied', 'work on an application'])(
    'is a contact again where they left the funder and now %s',
    async (now) => {
      const work = address();
      await formerColleague(work);
      const again =
        now === 'work on an application'
          ? (await t.colleague((await t.submitted()).id)).personId
          : await person({ given_name: 'Left', email: work });
      if (now === 'work on an application') {
        await asMigratorIn(t.tenantA.id, (client) =>
          client.query('UPDATE party.person SET email = $2 WHERE id = $1', [again, work]),
        );
      } else if (now === 'have applied') {
        const { id } = await t.submitted();
        await asMigratorIn(t.tenantA.id, (client) =>
          client.query('UPDATE grants.application SET applicant_person_id = $2 WHERE id = $1', [
            id,
            again,
          ]),
        );
      } else {
        const trust = await organisation('Synthetic Trust');
        await asMigratorIn(t.tenantA.id, (client) =>
          client.query(
            `INSERT INTO party.relationship
               (tenant_id, type, subject_id, subject_kind, object_id, object_kind)
             VALUES ($1, 'contact_for', $2, 'person', $3, 'organisation')`,
            [t.tenantA.id, again, trust],
          ),
        );
      }

      const read = await preview(eml({ from: work }));
      expect(read.direction).toBe('received');
      const people = read.parties.filter(({ kind }) => kind === 'person').map(({ id }) => id);
      // Their old record on the team is left out, though it has the same address.
      expect(people).toEqual([again]);
    },
  );

  it('is reached in a conversation, whether they were in the records then or came later', async () => {
    const { id } = await t.submitted();
    const tom = await t.colleague(id);
    const { id: conversation } = await t.staffStarted(id);
    const [mia, later] = [address(), address()];
    const known = await person({ given_name: 'Mia', email: mia });
    const own = `Synthetic ${randomUUID()}`;
    await answer(addTo(id, conversation, tom.personId, eml({ from: tom.email, body: own })), 201);
    const words = {
      from: `Synthetic ${randomUUID()}`,
      quoted: `Synthetic ${randomUUID()}`,
      cut: `Synthetic ${randomUUID()}`,
      later: `Synthetic ${randomUUID()}`,
    };
    const quoting = (text: string) =>
      `${text}\n\n-----Original Message-----\nFrom: Mia <${mia}>\nSent: Monday\nTo: Tom\n\nHello.`;
    const attachments = [{ name: 'Letter.pdf', bytes: pdf('Synthetic letter') }];
    const add = (file: Buffer, keep = 'new') =>
      answer(addTo(id, conversation, tom.personId, file, t.managerA, keep), 201);
    await add(eml({ from: mia, body: words.from, attachments }));
    await add(eml({ from: tom.email, body: quoting(words.quoted) }), 'all');
    // Copied in on this one, and nothing kept of it says so.
    await add(eml({ from: tom.email, to: mia, body: quoting(words.cut) }));
    await add(eml({ from: later, body: words.later }));

    const about = await exported(known);
    expect(about).toContain(words.from);
    expect(about).toContain('Letter.pdf');
    expect(about).toContain(words.quoted);
    for (const other of [words.cut, words.later, own]) expect(about).not.toContain(other);
    const came = await person({ given_name: 'Later', email: later });
    expect(await exported(came)).toContain(words.later);

    await erased(known);
    await erased(came);
    const { messages } = await t.staffRead(id, conversation);
    expect(messages.slice(1).map(({ body }) => body)).toEqual([
      own,
      'erased',
      'erased',
      words.cut,
      'erased',
    ]);
    expect(
      await t.rows(
        `SELECT f.name, s.erased_at IS NOT NULL AS gone FROM grants.message_email_file f
           JOIN grants.message_email e ON e.id = f.email_id JOIN app.file s ON s.id = f.file_id
          WHERE e.thread_id = $1`,
        [conversation],
      ),
    ).toEqual([{ name: 'erased', gone: true }]);
  });
});

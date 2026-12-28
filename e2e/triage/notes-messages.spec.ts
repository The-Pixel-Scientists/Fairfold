// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Notes and conversations on a submitted application, the way people meet
// them: a programme manager adds a note that mentions a colleague, and a
// mention of someone who cannot see the application is refused and changes
// nothing. The manager starts a conversation with the applicant, whose email
// carries the message; one whose words are kept out of the email says only
// that it is waiting. The applicant reads and replies in the portal. They
// never read a staff note, and every note, message and read is in the audit
// log without its text (rule 4).
//
// It reads what the journey left, so it runs after the journey.

import { signInApplicant, signInStaff, type Api } from '../support/api.ts';
import { axePages } from '../support/axe.ts';
import { subjectsTo, waitForMessages } from '../support/mail.ts';
import { need, person } from '../support/state.ts';
import { expect, inOrder, test } from '../support/test.ts';
import {
  auditReader,
  call,
  conversationWith,
  create,
  eventsAbout,
  MESSAGE,
  made,
  membershipIdOf,
  needsJourney,
  NOTE,
  REPLY,
} from './steps.ts';

inOrder();
needsJourney();

const applicationId = () => need('application1Id');
const notesPath = () => `/console/submissions/${applicationId()}/notes`;
const conversationsPath = () => `/console/submissions/${applicationId()}/conversations`;
const portalConversations = () => `/portal/applications/${applicationId()}/conversations`;
const PRIVATE = 'qzx-private: please call us about the survey';

interface Note {
  id: string;
  body: string;
  mentions: { membershipId: string }[];
}

let manager: Api;
let applicant: Api;
let reader: Api;
/** The conversation the manager starts, which the later tests read. */
let conversation = '';

test.describe('notes and messages on a submission', () => {
  test.beforeAll(async () => {
    manager = await signInStaff('northfield', 'manager');
    applicant = await signInApplicant('northfield', 'applicant1');
    reader = await auditReader();
  });

  test.afterAll(async () => {
    await Promise.all([manager.dispose(), applicant.dispose(), reader.dispose()]);
  });

  test('a note mentions a colleague who may see the application, and is audited without its text', async () => {
    const { members } = await manager.ok<{ members: { membershipId: string }[] }>(
      'GET',
      `/console/submissions/${applicationId()}/mentionable-members`,
    );
    const colleague = await membershipIdOf(reader, 'colleague');
    expect(members.map(({ membershipId }) => membershipId)).toContain(colleague);

    const before = await eventsAbout(reader, 'grants.application.note_added', applicationId());
    const note = await made<Note>(
      create(manager, notesPath(), { body: NOTE, mentions: [colleague] }),
    );
    expect(note.mentions.map(({ membershipId }) => membershipId)).toEqual([colleague]);

    const { notes } = await manager.ok<{ notes: Note[] }>('GET', notesPath());
    expect(notes[0]?.id).toBe(note.id);

    const after = await eventsAbout(reader, 'grants.application.note_added', applicationId());
    expect(after).toHaveLength(before.length + 1);
    expect(JSON.stringify(after)).not.toContain('qzx-note');
  });

  test('a mention of a member who cannot see the application is refused and no note is added', async () => {
    const reviewer = await membershipIdOf(reader, 'reviewer1');
    const before = (await manager.ok<{ notes: Note[] }>('GET', notesPath())).notes.length;
    const refused = await create(manager, notesPath(), { body: NOTE, mentions: [reviewer] });
    expect([400, 422]).toContain(refused.status);
    expect(refused.text).not.toContain(reviewer);
    expect((await manager.ok<{ notes: Note[] }>('GET', notesPath())).notes).toHaveLength(before);
  });

  test('the console shows the note, and the page passes axe', async ({ pages }) => {
    const page = await pages.staff('manager');
    await page.goto(`/northfield/submissions/${applicationId()}`);
    await page.getByRole('tab', { name: 'Notes' }).click();
    await expect(
      page
        .getByRole('region', { name: 'Notes' })
        .getByRole('list', { name: 'Notes, newest first' }),
    ).toContainText(NOTE);
    await axePages(page, [`/northfield/submissions/${applicationId()}`]);
  });

  test('the manager starts a conversation, and the applicant is emailed the message', async () => {
    const started = await made<{ id: string }>(
      create(manager, conversationsPath(), conversationWith(MESSAGE)),
    );
    conversation = started.id;
    const emailed = async () =>
      (await waitForMessages(person('applicant1').email)).filter(
        ({ subject, text }) =>
          subject === conversationWith(MESSAGE).subject && text.includes(MESSAGE),
      ).length;
    await expect
      .poll(emailed, { message: 'The applicant was not emailed the message.', timeout: 30_000 })
      .toBe(1);
  });

  test('words kept out of an email are in none, and it says only that a message is waiting', async () => {
    const waiting = async () =>
      (await subjectsTo(person('applicant1').email)).filter((subject) =>
        subject.startsWith('You have a new message'),
      ).length;
    const before = await waiting();
    await made(
      create(manager, `${conversationsPath()}/${conversation}/messages`, {
        body: PRIVATE,
        wordsInEmail: false,
      }),
    );
    await expect
      .poll(waiting, {
        message: 'The applicant was not told a message is waiting.',
        timeout: 30_000,
      })
      .toBeGreaterThan(before);
    for (const { text, subject } of await waitForMessages(person('applicant1').email)) {
      expect(`${subject} ${text}`).not.toContain('qzx-private');
    }
  });

  test('the applicant reads the conversation and replies, and the staff read is audited', async () => {
    const mine = `${portalConversations()}/${conversation}`;
    const thread = await applicant.ok<{ messages: { body: string }[] }>('GET', mine);
    expect(thread.messages.map(({ body }) => body)).toEqual([MESSAGE, PRIVATE]);
    await made(create(applicant, `${mine}/messages`, { body: REPLY }));

    const before = await eventsAbout(reader, 'grants.application.messages_viewed', applicationId());
    const staff = await manager.ok<{ messages: { body: string }[] }>(
      'GET',
      `${conversationsPath()}/${conversation}`,
    );
    expect(staff.messages.map(({ body }) => body)).toEqual([MESSAGE, PRIVATE, REPLY]);
    const after = await eventsAbout(reader, 'grants.application.messages_viewed', applicationId());
    expect(after).toHaveLength(before.length + 1);

    const sent = await eventsAbout(reader, 'grants.application.message_sent', applicationId());
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify([...after, ...sent])).not.toMatch(/qzx-(message|private|reply)/);
  });

  test('the applicant never reads a staff note', async () => {
    expect([401, 403, 404]).toContain((await call(applicant, 'GET', notesPath())).status);
    const answers = [
      await applicant.send('GET', `/portal/applications/${applicationId()}`),
      await applicant.send('GET', `${portalConversations()}/${conversation}`),
      await applicant.send('GET', '/portal/applications'),
    ];
    for (const { text } of answers) expect(text).not.toContain('qzx-note');
  });
});

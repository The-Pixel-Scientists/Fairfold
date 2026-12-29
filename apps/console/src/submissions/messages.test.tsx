// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  staffConversationDetailSchema,
  staffConversationListSchema,
} from '@pixel-scientists/grants/contracts';
import type {
  StaffConversation,
  StaffConversationDetail,
  StaffConversationList,
  StaffConversationMessage,
} from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { api as decisionApi, list as decisionList } from '../decisions/fixtures.ts';
import { problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { adjustmentsFor, api, detail, manager, ok, page, programmes, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail();
const SUBMISSION = `/northfield/submissions/${one.id}`;
const PAGE = `${SUBMISSION}/conversations`;
const REPORT = uuid(901);
const BANK = uuid(902);
const PRIYA = uuid(911);
const TOM = uuid(912);
const LIST = `GET /console/submissions/${one.id}/conversations`;
const START = `POST /console/submissions/${one.id}/conversations`;
const at = (id: string, rest = '') => `/console/submissions/${one.id}/conversations/${id}${rest}`;

const conversation = (change: Partial<StaffConversation> = {}): StaffConversation => ({
  id: REPORT,
  subject: 'Second quarter report',
  about: null,
  startedAt: '2026-10-20T09:00:00.000Z',
  lastMessageAt: '2026-10-22T10:00:00.000Z',
  messageCount: 1,
  unreadCount: 0,
  with: null,
  heldCount: 0,
  ...change,
});

const bank = conversation({
  id: BANK,
  subject: 'Bank details',
  lastMessageAt: '2026-10-18T10:00:00.000Z',
  with: { personId: PRIYA, name: 'Priya Shah' },
});

const list = (change: Partial<StaffConversationList> = {}): StaffConversationList =>
  staffConversationListSchema.parse({
    applicant: 'Low Fellgate Young Carers',
    awarded: true,
    conversations: [conversation(), bank],
    unreadCount: 0,
    heldCount: 0,
    people: [
      { personId: PRIYA, name: 'Priya Shah', part: 'applicant', hasEmail: true },
      { personId: TOM, name: 'Tom Reid', part: 'colleague', hasEmail: true },
    ],
    repliesByEmail: true,
    ...change,
  });

const message = (
  n: number,
  change: Partial<StaffConversationMessage> = {},
): StaffConversationMessage => ({
  id: uuid(1000 + n),
  side: 'applicant',
  automatic: false,
  authorName: 'Priya Shah',
  body: `Synthetic message ${String(n)}`,
  sentAt: '2026-10-22T10:00:00.000Z',
  unread: false,
  fromAddress: null,
  dropped: null,
  files: [],
  emailedTo: [],
  changes: [],
  ...change,
});

const opened = (
  messages: readonly StaffConversationMessage[],
  change: Partial<StaffConversationDetail> = {},
): StaffConversationDetail =>
  staffConversationDetailSchema.parse({
    ...conversation(),
    currency: 'GBP',
    messages,
    held: [],
    ...change,
  });

const reads = (extra = {}) => ({
  ...manager(),
  [LIST]: ok(list()),
  [`GET ${at(REPORT)}`]: ok(opened([message(1)])),
  ...extra,
});

const panel = () => screen.findByRole('region', { name: 'Second quarter report' });

describe('the conversations on a submission', () => {
  const submissionReads = (extra = {}) => ({
    ...reads(),
    [api.programmes]: ok(programmes),
    [api.stages]: ok({ stages: [] }),
    [api.one(one.id)]: ok(one),
    [api.files(one.id)]: ok({ attachments: [] }),
    [api.list()]: ok(page([one])),
    [api.assignments(one.id)]: ok({ assignments: [] }),
    [api.adjustments(one.id)]: ok(adjustmentsFor([])),
    [decisionApi.list]: ok(decisionList([])),
    ...extra,
  });

  it('are listed when the member opens the section, and none of them is read', async () => {
    const user = userEvent.setup();
    const sent = stubApi(
      submissionReads({
        [LIST]: ok(
          list({
            conversations: [conversation({ unreadCount: 2 }), { ...bank, heldCount: 1 }],
          }),
        ),
      }),
    );
    openConsole(SUBMISSION);
    await user.click(await screen.findByRole('tab', { name: 'Conversations' }));

    const region = await screen.findByRole('region', { name: 'Conversations' });
    const report = await within(region).findByRole('link', { name: /Second quarter report/ });
    expect(report).toHaveProperty('pathname', `${PAGE}/${REPORT}`);
    expect(report.textContent).toContain('2 new');
    expect(report.textContent).toContain('Everyone on the grant');
    const other = within(region).getByRole('link', { name: /Bank details/ });
    expect(other.textContent).toContain('Priya Shah only');
    expect(other.textContent).toContain('1 to check');
    expect(within(region).getByRole('link', { name: 'Start a conversation' })).toHaveProperty(
      'pathname',
      `${PAGE}/new`,
    );
    expect(sent.some(({ key }) => key.startsWith(`GET ${at('')}`))).toBe(false);
  });

  it('say why they did not load, and offer another go', async () => {
    const user = userEvent.setup();
    let tries = 0;
    stubApi(
      submissionReads({
        [LIST]: () => {
          tries += 1;
          return tries === 1
            ? problem(500, 'The conversations did not load.')
            : ok(list({ conversations: [] }));
        },
      }),
    );
    openConsole(SUBMISSION);
    await user.click(await screen.findByRole('tab', { name: 'Conversations' }));
    const region = await screen.findByRole('region', { name: 'Conversations' });
    await user.click(await within(region).findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Nobody has written yet/)).toBeTruthy();
  });
});

describe('the conversations page', () => {
  it('opens none by itself, since reading one is recorded', async () => {
    const sent = stubApi(reads());
    openConsole(PAGE);

    expect(await screen.findByText('Choose a conversation to read it.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Low Fellgate Young Carers' })).toHaveProperty(
      'pathname',
      `/northfield/grants/${one.id}`,
    );
    expect(sent.some(({ key }) => key.startsWith(`GET ${at('')}`))).toBe(false);
  });

  it('shows who wrote each message, how it came and how its emails went', async () => {
    const file = { id: uuid(950), type: 'application/pdf' as const, bytes: 2048 };
    stubApi(
      reads({
        [`GET ${at(REPORT)}`]: ok(
          opened([
            message(1, { side: 'staff', automatic: true, authorName: null }),
            message(2, {
              fromAddress: 'priya@example.org',
              files: [
                { name: 'accounts.pdf', file, refusal: null },
                { name: 'macro.exe', file: null, refusal: 'type_not_allowed' },
              ],
            }),
            message(3, {
              side: 'staff',
              authorName: 'Ada Reed',
              emailedTo: [
                { name: 'Priya Shah', status: 'sent' },
                { name: 'Tom Reid', status: 'failed' },
              ],
            }),
          ]),
        ),
      }),
    );
    openConsole(`${PAGE}/${REPORT}`);

    const messages = await within(await panel()).findByRole('list', {
      name: 'Messages, oldest first',
    });
    const [automatic, emailed, ours] = [...messages.children].map((item) => item.textContent);
    expect(automatic).toContain('sent automatically');
    expect(emailed).toContain('Priya Shah');
    expect(emailed).toContain('by email from priya@example.org');
    expect(emailed).toContain('not kept, as we do not take this type of file');
    expect(
      within(messages).getByRole('link', { name: 'accounts.pdf' }).getAttribute('href'),
    ).toContain(at(REPORT, `/files/${file.id}`));
    expect(ours).toContain('Ada Reed');
    expect(ours).toContain('Emailed to Priya Shah.');
    expect(ours).toContain('The email to Tom Reid could not be sent.');
    expect(screen.getByText('With everyone: Priya Shah and Tom Reid')).toBeTruthy();
  });

  it('marks new messages, marks them read as its own call, and clears the count in the list', async () => {
    const sent = stubApi(
      reads({
        [LIST]: ok(list({ conversations: [conversation({ unreadCount: 1 }), bank] })),
        [`GET ${at(REPORT)}`]: ok(
          opened([message(1), message(2, { unread: true })], { unreadCount: 1 }),
        ),
        [`POST ${at(REPORT, '/read')}`]: { status: 204 },
      }),
    );
    openConsole(`${PAGE}/${REPORT}`);

    expect(await within(await panel()).findByText('New')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByText('1 new')).toBeNull();
    });
    expect(sent.filter(({ key }) => key === `POST ${at(REPORT, '/read')}`)).toHaveLength(1);
    expect(within(await panel()).getByText('New')).toBeTruthy();
  });

  it('replies to everyone by email, shows the reply last, and keeps it out of the address', async () => {
    const user = userEvent.setup();
    const sent = stubApi(
      reads({
        [`POST ${at(REPORT, '/messages')}`]: (body: unknown) => ({
          status: 201,
          body: opened([
            message(1),
            message(2, {
              side: 'staff',
              authorName: 'Ada Reed',
              body: (body as { body: string }).body,
            }),
          ]),
        }),
      }),
    );
    openConsole(`${PAGE}/${REPORT}`);
    const region = await panel();

    const box = within(region).getByRole('textbox', { name: /Reply to everyone/ });
    expect(within(region).getByText(/emailed to Priya Shah and Tom Reid/)).toBeTruthy();
    await user.type(box, 'We have your accounts.');
    await user.click(within(region).getByRole('button', { name: 'Send by email' }));

    const last = (await within(region).findByText('We have your accounts.')).closest('li');
    await waitFor(() => {
      expect(document.activeElement).toBe(last);
    });
    expect(sent.find(({ key }) => key === `POST ${at(REPORT, '/messages')}`)?.body).toEqual({
      body: 'We have your accounts.',
      wordsInEmail: true,
    });
    expect(box).toHaveProperty('value', '');
    expect(window.location.href).not.toContain('accounts');
    expect(document.title).not.toContain('accounts');
  });

  it('keeps the words out of the email when asked, and reuses the key of a lost attempt', async () => {
    const user = userEvent.setup();
    let tries = 0;
    const sent = stubApi(
      reads({
        [`POST ${at(REPORT, '/messages')}`]: () => {
          tries += 1;
          return tries === 1
            ? problem(500, 'The service is busy. Try again.')
            : { status: 201, body: opened([message(1), message(2, { side: 'staff' })]) };
        },
      }),
    );
    openConsole(`${PAGE}/${REPORT}`);
    const region = await panel();

    await user.type(within(region).getByRole('textbox', { name: /Reply to everyone/ }), 'Private.');
    await user.click(
      within(region).getByRole('checkbox', { name: 'Keep these words out of the email' }),
    );
    await user.click(within(region).getByRole('button', { name: 'Send by email' }));
    await within(region).findAllByText('The service is busy. Try again.');
    await user.click(within(region).getByRole('button', { name: 'Send by email' }));
    await within(region).findByText('Synthetic message 2');

    const bodies = sent.filter(({ key }) => key === `POST ${at(REPORT, '/messages')}`);
    expect(bodies.map(({ body }) => body)).toEqual([
      { body: 'Private.', wordsInEmail: false },
      { body: 'Private.', wordsInEmail: false },
    ]);
    const keys = vi
      .mocked(fetch)
      .mock.calls.filter(
        ([url, init]) =>
          typeof url === 'string' && url.endsWith('/messages') && init?.method === 'POST',
      )
      .map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('refuses a blank reply before it is sent', async () => {
    const user = userEvent.setup();
    const sent = stubApi(reads());
    openConsole(`${PAGE}/${REPORT}`);
    const region = await panel();

    await user.click(within(region).getByRole('button', { name: 'Send by email' }));

    const summary = await within(region).findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Enter a message.' })).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
  });

  it('takes no reply to one person who has left', async () => {
    stubApi(
      reads({
        [`GET ${at(REPORT)}`]: ok(
          opened([message(1)], { with: { personId: uuid(999), name: 'Sam Oduya' } }),
        ),
      }),
    );
    openConsole(`${PAGE}/${REPORT}`);

    expect(await screen.findByText(/Sam Oduya no longer works on this/)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('an email held for staff to check', () => {
  const EMAIL = uuid(970);
  const DECIDE = `PUT ${at(REPORT, `/emails/${EMAIL}`)}`;
  const held = {
    id: EMAIL,
    receivedAt: '2026-10-23T08:00:00.000Z',
    fromName: 'P Shah',
    fromAddress: 'priya.home@example.net',
    repliesFor: 'Priya Shah',
    reason: 'other_sender' as const,
    body: 'From my other address.',
    files: [],
  };
  const waiting = opened([message(1)], { held: [held], heldCount: 1 });

  it('says why, and becomes a message once it is added', async () => {
    const user = userEvent.setup();
    const sent = stubApi(
      reads({
        [`GET ${at(REPORT)}`]: ok(waiting),
        [DECIDE]: ok(
          opened([message(1), message(2, { body: held.body, fromAddress: held.fromAddress })]),
        ),
      }),
    );
    openConsole(`${PAGE}/${REPORT}`);
    const region = await panel();

    expect(
      within(region).getByText(/an address that nobody in this conversation uses/),
    ).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: /Add to the conversation/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Add this as a message from Priya Shah?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }));

    await waitFor(() => {
      expect(within(region).queryByRole('heading', { name: 'Emails to check' })).toBeNull();
    });
    expect(sent.find(({ key }) => key === DECIDE)?.body).toEqual({ decision: 'add' });
  });

  it('asks before one is set aside, since its words are deleted', async () => {
    const user = userEvent.setup();
    const sent = stubApi(
      reads({ [`GET ${at(REPORT)}`]: ok(waiting), [DECIDE]: ok(opened([message(1)])) }),
    );
    openConsole(`${PAGE}/${REPORT}`);
    const region = await panel();

    await user.click(within(region).getByRole('button', { name: /Set aside/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Set this email aside?' });
    expect(within(dialog).getByText(/this cannot be undone/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Set it aside' }));

    await waitFor(() => {
      expect(within(region).queryByText(held.body)).toBeNull();
    });
    expect(sent.find(({ key }) => key === DECIDE)?.body).toEqual({ decision: 'discard' });
  });
});

describe('starting a conversation', () => {
  const answer = (body: unknown) => ({
    status: 201,
    body: opened([message(1, { side: 'staff', body: (body as { body: string }).body })]),
  });

  it('is with everyone unless one person is chosen, and opens once it is sent', async () => {
    const user = userEvent.setup();
    const sent = stubApi(reads({ [START]: answer }));
    openConsole(`${PAGE}/new`);

    await user.type(await screen.findByRole('textbox', { name: /Subject/ }), 'Bank details');
    expect(screen.getByRole('radio', { name: 'Everyone on the grant' })).toHaveProperty(
      'checked',
      true,
    );
    await user.click(screen.getByRole('radio', { name: 'Tom Reid only' }));
    expect(screen.getByText(/This is emailed to Tom Reid and kept here/)).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: /Message/ }), 'Please check these.');
    await user.click(screen.getByRole('button', { name: 'Send by email' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe(`${PAGE}/${REPORT}`);
    });
    expect(sent.find(({ key }) => key === START)?.body).toEqual({
      subject: 'Bank details',
      personId: TOM,
      body: 'Please check these.',
      wordsInEmail: true,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says where replies arrive, and who has no address', async () => {
    stubApi(
      reads({
        [LIST]: ok(
          list({
            repliesByEmail: false,
            people: [
              { personId: PRIYA, name: 'Priya Shah', part: 'applicant', hasEmail: true },
              { personId: TOM, name: 'Tom Reid', part: 'colleague', hasEmail: false },
            ],
          }),
        ),
      }),
    );
    openConsole(`${PAGE}/new`);

    expect(
      await screen.findByText(
        /emailed to Priya Shah and kept here\. They answer in the portal.*Tom Reid will read it in the portal/,
      ),
    ).toBeTruthy();
  });

  it('asks for a subject and a message', async () => {
    const user = userEvent.setup();
    const sent = stubApi(reads());
    openConsole(`${PAGE}/new`);
    await user.click(await screen.findByRole('button', { name: 'Send by email' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Enter a subject.' })).toBeTruthy();
    expect(within(summary).getByRole('link', { name: 'Enter a message.' })).toBeTruthy();
    expect(sent.some(({ key }) => key === START)).toBe(false);
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  conversationEmailSchema,
  staffConversationDetailSchema,
  staffConversationListSchema,
} from '@pixel-scientists/grants/contracts';
import type { ConversationEmail } from '@pixel-scientists/grants/contracts';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { stubUploads } from '../testing/uploads.ts';
import { detail, manager, ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail();
const PAGE = `/northfield/submissions/${one.id}/conversations`;
const API = `/console/submissions/${one.id}`;
const REPORT = uuid(901);
const PRIYA = uuid(911);
const TOM = uuid(912);

const conversation = {
  id: REPORT,
  subject: 'Second quarter report',
  about: null,
  startedAt: '2026-10-20T09:00:00.000Z',
  lastMessageAt: '2026-10-22T10:00:00.000Z',
  messageCount: 1,
  unreadCount: 0,
  with: null,
  heldCount: 0,
};
const list = staffConversationListSchema.parse({
  applicant: 'Low Fellgate Young Carers',
  awarded: false,
  conversations: [conversation],
  unreadCount: 0,
  heldCount: 0,
  people: [
    { personId: PRIYA, name: 'Priya Shah', part: 'applicant', hasEmail: true },
    { personId: TOM, name: 'Tom Reid', part: 'colleague', hasEmail: true },
  ],
  repliesByEmail: true,
});
const message = (n: number, change: object = {}) => ({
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
const opened = (...messages: object[]) =>
  staffConversationDetailSchema.parse({ ...conversation, currency: 'GBP', messages, held: [] });

const email = (change: Partial<ConversationEmail> = {}): ConversationEmail =>
  conversationEmailSchema.parse({
    subject: 'The report',
    sentAt: '2026-10-19T08:00:00.000Z',
    fromName: 'Tom Reid',
    fromAddress: 'tom@example.org',
    fromTeam: false,
    body: 'It will be late.',
    whole: null,
    files: [],
    personId: TOM,
    alreadyIn: null,
    ...change,
  });

const added = opened(
  message(1),
  message(2, {
    authorName: 'Tom Reid',
    body: 'It will be late.',
    fromAddress: 'tom@example.org',
    dropped: { by: 'Ada Reed', emailedAt: '2026-10-19T08:00:00.000Z' },
  }),
);

const uploading = (read: ConversationEmail) =>
  stubUploads((url) =>
    url.endsWith('/read-email-files') ? ok(read) : { status: 201, body: added },
  );

function openPage(path: string) {
  stubApi({
    ...manager(),
    [`GET ${API}/conversations`]: ok(list),
    [`GET ${API}/conversations/${REPORT}`]: ok(opened(message(1))),
  });
  openConsole(path);
}

const drop = () =>
  fireEvent.drop(document.body, {
    dataTransfer: {
      files: [new File(['From: tom@example.org'], 'The report.msg')],
      types: ['Files'],
      getData: () => '',
    },
  });

describe('an email dropped on a conversation', () => {
  it('is added as a message from whoever uses its address, and says who added it', async () => {
    const user = userEvent.setup();
    const uploads = uploading(email());
    openPage(`${PAGE}/${REPORT}`);
    await screen.findByLabelText('Add an email');
    drop();

    const dialog = await screen.findByRole('dialog', { name: 'Add this email' });
    expect(
      await within(dialog).findByText(/Priya Shah and Tom Reid can read it in the portal/),
    ).toBeTruthy();
    expect(within(dialog).getByRole('radio', { name: 'Tom Reid' })).toHaveProperty('checked', true);
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }));

    const messages = await screen.findByRole('list', { name: 'Messages, oldest first' });
    const last = await within(messages).findByText('It will be late.');
    const item = last.closest('li');
    expect(item?.textContent).toContain('by email from tom@example.org, sent 19 October 2026');
    expect(item?.textContent).toContain('added by Ada Reed');
    expect(document.activeElement).toBe(item);
    expect(uploads.map(({ url }) => url)).toEqual([
      `/api${API}/read-email-files`,
      `/api${API}/conversations/${REPORT}/email-files?personId=${TOM}&words=new`,
    ]);
  });

  it('leaves out the earlier emails under it, unless the member keeps them', async () => {
    const user = userEvent.setup();
    const whole =
      'It will be late.\n\nFrom: Mia\nSent: Monday\nTo: Tom\n\nBetween us, no more money.';
    const uploads = uploading(email({ whole }));
    openPage(`${PAGE}/${REPORT}`);
    await screen.findByLabelText('Add an email');
    drop();
    const dialog = await screen.findByRole('dialog', { name: 'Add this email' });
    const says = await within(dialog).findByRole('region', { name: 'What it says' });
    expect(within(dialog).getByRole('radio', { name: /Only what they wrote/ })).toHaveProperty(
      'checked',
      true,
    );
    expect(says.textContent).toBe('It will be late.');
    await user.click(within(dialog).getByRole('radio', { name: 'The whole email' }));
    expect(says.textContent).toBe(whole);
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }));
    await screen.findByRole('list', { name: 'Messages, oldest first' });
    expect(uploads[1]?.url).toContain('words=all');
  });

  it('asks who wrote one from an address nobody uses', async () => {
    const user = userEvent.setup();
    const uploads = uploading(email({ fromAddress: 'home@example.org', personId: null }));
    openPage(`${PAGE}/${REPORT}`);
    await screen.findByLabelText('Add an email');
    drop();
    const dialog = await screen.findByRole('dialog', { name: 'Add this email' });
    expect(await within(dialog).findByText(/Nobody here uses home@example.org/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Add it' }));
    expect(
      (await within(dialog).findAllByText('Choose who wrote it.')).length,
    ).toBeGreaterThanOrEqual(1);
    expect(uploads).toHaveLength(1);
  });

  it.each([
    [{ fromTeam: true, personId: null }, /Your team sent this email/],
    [{ alreadyIn: REPORT }, /in this conversation already/],
  ])('refuses one that cannot go in, with the reason', async (change, reason) => {
    uploading(email(change));
    openPage(`${PAGE}/${REPORT}`);
    await screen.findByLabelText('Add an email');
    drop();
    const dialog = await screen.findByRole('dialog', { name: 'Add this email' });
    expect(await within(dialog).findByText(reason)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Add it' })).toBeNull();
  });

  it('does not start a second conversation from one email, and links to the first', async () => {
    uploading(email({ alreadyIn: REPORT }));
    openPage(PAGE);
    await screen.findByLabelText('Add an email');
    drop();
    const dialog = await screen.findByRole('dialog', {
      name: 'Start a conversation from this email',
    });
    expect(
      await within(dialog).findByRole('link', { name: 'Open that conversation' }),
    ).toHaveProperty('pathname', `${PAGE}/${REPORT}`);
    expect(within(dialog).queryByRole('button', { name: 'Start the conversation' })).toBeNull();
  });

  it('starts a conversation with only its writer, unless the member says otherwise', async () => {
    const user = userEvent.setup();
    const uploads = uploading(email());
    openPage(PAGE);
    await screen.findByLabelText('Add an email');
    drop();
    const dialog = await screen.findByRole('dialog', {
      name: 'Start a conversation from this email',
    });
    expect(
      await within(dialog).findByRole('radio', { name: /Only the person who wrote it/ }),
    ).toHaveProperty('checked', true);
    await user.click(within(dialog).getByRole('button', { name: 'Start the conversation' }));

    expect(await screen.findByRole('region', { name: 'Second quarter report' })).toBeTruthy();
    expect(uploads[1]?.url).toBe(`/api${API}/email-files?personId=${TOM}&words=new&with=person`);
  });
});

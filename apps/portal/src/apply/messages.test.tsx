// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Conversations with the funder about one application: the list of them, who
// sent each message without naming staff, what is new, reading before marking read, plain-text bodies,
// one message per press of "Send message", the errors, and that a draft reply
// never leaves the page except through a send.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import {
  CONVERSATION_ID,
  message,
  messageServer,
  noConversations,
  STARTED_ID,
} from '../testing/messages.ts';
import type { MessageServer } from '../testing/messages.ts';
import { signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const list = `/portal/applications/${APPLICATION_ID}/conversations`;
const route = `${list}/${CONVERSATION_ID}/messages`;
const opened = `${home}/messages/${CONVERSATION_ID}`;
const submitted = application({ status: 'submitted', submittedAt: '2026-10-21T12:00:00.000Z' });
const h1 = (name: string) => screen.findByRole('heading', { level: 1, name });
const box = () => screen.getByRole('textbox', { name: /Reply to the funder/ });
const sendButton = () => screen.getByRole('button', { name: 'Send message' });

function open(path: string, thread: MessageServer, extra = {}) {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(submitted).handlers,
    ...thread.handlers,
    ...extra,
  });
  openPortal(path);
  return sent;
}

function sender(thread: MessageServer) {
  const post = thread.handlers[`POST ${route}`];
  if (post === undefined) throw new Error('No send handler.');
  return post;
}

const twoNew = () =>
  messageServer(APPLICATION_ID, [
    message({ side: 'applicant', body: 'Can we change the start date?' }),
    message({ body: 'Yes, that is fine.', unread: true, sentAt: '2026-11-03T14:30:00.000Z' }),
    message({ body: 'Please send a bank letter.', unread: true }),
  ]);

const oneSeen = () => messageServer(APPLICATION_ID, [message({ body: 'Seen already.' })]);

describe('the list of conversations', () => {
  it('links to each one, with how many messages are new and who else can read it', async () => {
    open(
      `${home}/messages`,
      messageServer(APPLICATION_ID, [message({ unread: true }), message({ unread: true })], {
        subject: 'Your bank details',
        justYou: true,
      }),
    );

    expect(await screen.findByText(/You have 2 new messages\./)).toBeTruthy();
    const card = screen.getByRole('link', { name: 'Your bank details' });
    expect(card).toHaveProperty('pathname', opened);
    const item = card.closest('li');
    expect(item?.textContent).toContain('2 new');
    expect(item?.textContent).toContain('Only between you and the funder.');
  });

  it('says so plainly when there are none, and offers to write', async () => {
    open(`${home}/messages`, messageServer(APPLICATION_ID));

    expect(await screen.findByText('There are no messages yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Write to the funder' })).toHaveProperty(
      'pathname',
      `${home}/messages/new`,
    );
    expect(screen.queryByText(/new message/)).toBeNull();
  });

  it('shows the not found screen for another applicant application', async () => {
    stubApi({
      ...signedIn,
      ...applicationServer(submitted).handlers,
      ...noConversations(APPLICATION_ID),
    });
    openPortal(`${home}/messages`);

    expect(await screen.findByText(/We cannot find this application/)).toBeTruthy();
  });
});

describe('an address in a message', () => {
  it('is a link where it is in this portal, and only words where it is not', async () => {
    const here = `${window.location.origin}${home}`;
    const body = `See your application:\n${here}.\nOr https://example.org/elsewhere`;
    open(opened, messageServer(APPLICATION_ID, [message({ automatic: true, body })]));

    expect((await screen.findByRole('link', { name: here })).getAttribute('href')).toBe(here);
    expect(screen.getByText(/example\.org\/elsewhere/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /elsewhere/ })).toBeNull();
  });
});

describe('starting a conversation', () => {
  const subject = () => screen.getByRole('textbox', { name: /Subject/ });
  const words = () => screen.getByRole('textbox', { name: /Message/ });

  it('sends a subject and a message, then opens the conversation', async () => {
    const user = userEvent.setup();
    const server = messageServer(APPLICATION_ID);
    open(`${home}/messages/new`, server);
    await h1('Write to the funder');
    await screen.findByText(/Everyone who works on this application with you can read/);

    await user.type(subject(), 'A later start');
    await user.type(words(), 'Could we start in May?');
    await user.click(sendButton());

    await waitFor(() => {
      expect(window.location.pathname).toBe(`${home}/messages/${STARTED_ID}`);
    });
    expect(server.starts).toEqual([{ subject: 'A later start', body: 'Could we start in May?' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks for both, in the error summary, and sends nothing', async () => {
    const user = userEvent.setup();
    const server = messageServer(APPLICATION_ID);
    open(`${home}/messages/new`, server);
    await screen.findByText(/Everyone who works on this application with you can read/);

    await user.click(sendButton());

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Enter a subject.' })).toBeTruthy();
    expect(within(summary).getByRole('link', { name: 'Enter a message.' })).toBeTruthy();
    expect(server.starts).toEqual([]);
  });
});

describe('a conversation', () => {
  it('shows each message from "You", a colleague or "The funder", oldest first, in UK time', async () => {
    const server = twoNew();
    server.messages.push(
      message({ side: 'applicant', mine: false, authorName: 'Tom Reid', byEmail: true }),
      message({ automatic: true, body: 'Your report is due.' }),
    );
    open(opened, server);

    expect(await h1('Your start date')).toBeTruthy();
    await screen.findByText('Please send a bank letter.');
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'You',
      'The funder',
      'The funder',
      'Tom Reid',
      'The funder',
    ]);
    const items = headings.map((heading) => heading.closest('li')?.textContent);
    expect(items[0]).toContain('Can we change the start date?');
    expect(items[1]).toContain('3 November 2026 at 2:30pm, UK time');
    expect(items[3]).toContain('by email');
    expect(items[4]).toContain('sent automatically');
  });

  it('says who can read it', async () => {
    open(opened, messageServer(APPLICATION_ID, [message()], { justYou: true }));

    expect(await screen.findByText(/Only you and the funder can read this\./)).toBeTruthy();
  });

  it('links to a file that came by email, and names one that was not kept', async () => {
    const file = {
      id: '00000000-0000-4000-8000-00000000f001',
      type: 'application/pdf' as const,
      bytes: 2048,
    };
    open(
      opened,
      messageServer(APPLICATION_ID, [
        message({
          side: 'applicant',
          byEmail: true,
          files: [
            { name: 'accounts.pdf', file, refusal: null },
            { name: 'macro.exe', file: null, refusal: 'type_not_allowed' },
          ],
        }),
      ]),
    );

    const link = await screen.findByRole('link', { name: 'accounts.pdf' });
    expect(link.getAttribute('href')).toContain(`${list}/${CONVERSATION_ID}/files/${file.id}`);
    expect(screen.queryByRole('link', { name: 'macro.exe' })).toBeNull();
    expect(screen.getByText('could not be kept')).toBeTruthy();
  });

  it('marks new messages in words and marks them read once, after they are shown', async () => {
    const server = twoNew();
    open(opened, server);
    await screen.findByText('Please send a bank letter.');
    await waitFor(() => {
      expect(server.marked()).toBe(1);
    });
    expect(screen.getAllByText('New')).toHaveLength(2);
  });

  it('does not mark read when nothing is new', async () => {
    const none = oneSeen();
    open(opened, none);

    await screen.findByText('Seen already.');
    expect(none.marked()).toBe(0);
  });

  it('shows a body as plain text: no markup, no links', async () => {
    const body = 'See <b>this</b>\nhttps://example.org/x\n**bold**';
    open(opened, messageServer(APPLICATION_ID, [message({ body })]));

    const text = await screen.findByText(/See <b>this<\/b>/);
    expect(text.textContent).toBe(body);
    expect(text.querySelector('b, a')).toBeNull();
    expect(
      within(screen.getByRole('main')).queryByRole('link', { name: /example\.org/ }),
    ).toBeNull();
  });

  it('shows the not found screen for one the applicant is not in, and marks nothing', async () => {
    const sent = open(opened, oneSeen(), {
      [`GET ${list}/${CONVERSATION_ID}`]: problem(404, 'Not found.'),
    });

    expect(await screen.findByText(/We cannot find this conversation/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to your messages' })).toHaveProperty(
      'pathname',
      `${home}/messages`,
    );
    expect(sent.some(({ key }) => key.endsWith('/read'))).toBe(false);
  });
});

describe('sending a reply', () => {
  it('adds the message to the thread, clears the box and says "Message sent"', async () => {
    const user = userEvent.setup();
    const thread = oneSeen();
    open(opened, thread);
    await screen.findByText('Seen already.');

    await user.type(box(), 'Thank you.');
    await user.click(sendButton());

    expect(await screen.findByText('Message sent')).toBeTruthy();
    expect(thread.sends).toEqual(['Thank you.']);
    expect(screen.getByText('Thank you.')).toBeTruthy();
    expect(box()).toHaveProperty('value', '');
    expect(document.activeElement?.textContent).toBe('Message sent');
  });

  it('sends the same idempotency key on a retry, and a new one for a new message', async () => {
    const user = userEvent.setup();
    const thread = oneSeen();
    const post = sender(thread);
    let tries = 0;
    open(opened, thread, {
      [`POST ${route}`]: (body: unknown) => {
        tries += 1;
        return tries === 1 ? problem(500, 'Failed.') : post(body);
      },
    });
    await screen.findByText('Seen already.');
    const keys = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(
          ([url, init]) =>
            typeof url === 'string' && url.endsWith('/messages') && init?.method === 'POST',
        )
        .map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'));

    await user.type(box(), 'First.');
    await user.click(sendButton());
    expect((await screen.findAllByText(/Your message was not sent\./)).length).toBeGreaterThan(0);
    expect(box()).toHaveProperty('value', 'First.');

    await user.click(sendButton());
    await screen.findByText('Message sent');
    const [first, retry] = keys();
    expect(first).toBeTruthy();
    expect(retry).toBe(first);

    await user.type(box(), 'Second.');
    await user.click(sendButton());
    await waitFor(() => {
      expect(thread.sends).toEqual(['First.', 'Second.']);
    });
    expect(keys()[2]).not.toBe(first);
  });

  it('makes one message when the button is pressed twice', async () => {
    const user = userEvent.setup();
    const thread = oneSeen();
    const post = sender(thread);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    open(opened, thread, {
      [`POST ${route}`]: (body: unknown) => held.then(() => post(body)),
    });
    await screen.findByText('Seen already.');

    await user.type(box(), 'Once.');
    await user.click(sendButton());
    await user.click(sendButton());
    release();

    await screen.findByText('Message sent');
    expect(thread.sends).toEqual(['Once.']);
  });

  it('refuses a blank message with the error summary, and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = open(opened, oneSeen());
    await screen.findByText('Seen already.');

    await user.type(box(), '   ');
    await user.click(sendButton());

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Enter a message.' })).toBeTruthy();
    expect(summary).toBe(document.activeElement);
    expect(sent.some(({ key }) => key === `POST ${route}`)).toBe(false);
  });

  it('refuses a message that is too long, in words', async () => {
    const user = userEvent.setup();
    open(opened, oneSeen());
    await screen.findByText('Seen already.');

    // The count is in the same words as the count under a form's answer.
    expect(screen.getByText('You have 10,000 characters left')).toBeTruthy();
    await user.click(box());
    await user.paste('a'.repeat(10_001));
    expect(screen.getByText('You have 1 character too many')).toBeTruthy();
    await user.click(sendButton());

    expect(
      await within(await screen.findByRole('alert')).findByText(
        /Your message must be 10,000 characters or fewer/,
      ),
    ).toBeTruthy();
  });

  it('shows the problem the server gives when it refuses, and keeps the text', async () => {
    const user = userEvent.setup();
    open(opened, oneSeen(), {
      [`POST ${route}`]: problem(422, 'You cannot send messages about this application.'),
    });
    await screen.findByText('Seen already.');

    await user.type(box(), 'Hello');
    await user.click(sendButton());

    expect(
      await within(await screen.findByRole('alert')).findByText(
        'You cannot send messages about this application.',
      ),
    ).toBeTruthy();
    expect(box()).toHaveProperty('value', 'Hello');
  });
});

describe('a reply that is not sent', () => {
  it('asks before the applicant leaves with words typed', async () => {
    const user = userEvent.setup();
    open(opened, oneSeen());
    await screen.findByText('Seen already.');

    await user.type(box(), 'Not finished');
    await user.click(screen.getByRole('link', { name: 'Back to your messages' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/You have not sent your message/)).toBeTruthy();
    expect(window.location.pathname).toBe(opened);
  });

  it('does not ask when nothing is typed', async () => {
    const user = userEvent.setup();
    open(opened, oneSeen());
    await screen.findByText('Seen already.');

    await user.click(screen.getByRole('link', { name: 'Back to your messages' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(window.location.pathname).toBe(`${home}/messages`);
    });
  });

  it('is kept in no storage, address or page title', async () => {
    const user = userEvent.setup();
    open(opened, oneSeen());
    await screen.findByText('Seen already.');

    await user.type(box(), 'Private words');

    expect(JSON.stringify(Object.entries(window.localStorage))).not.toContain('Private');
    expect(JSON.stringify(Object.entries(window.sessionStorage))).not.toContain('Private');
    expect(window.location.href).not.toContain('Private');
    expect(document.title).not.toContain('Private');
  });
});

describe('the link to the messages', () => {
  it('shows how many are new on the application page, in its name', async () => {
    open(home, twoNew());

    expect(await screen.findByRole('link', { name: /^Messages,\s*2 new$/ })).toHaveProperty(
      'pathname',
      `${home}/messages`,
    );
  });

  it('shows no count when none are new', async () => {
    open(home, messageServer(APPLICATION_ID, [message()]));

    expect(await screen.findByRole('link', { name: 'Messages' })).toBeTruthy();
  });

  it('is not shown for a draft', async () => {
    stubApi({ ...signedIn, ...applicationServer(application()).handlers });
    openPortal(home);

    await screen.findByText(/Do one section at a time/);
    expect(screen.queryByRole('link', { name: /^Messages/ })).toBeNull();
  });
});

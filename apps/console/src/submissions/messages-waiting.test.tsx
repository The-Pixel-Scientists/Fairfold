// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The conversations waiting across every submission and grant: what each
// says, the ones the member looks after, its pages, and the way to it from
// the lists of submissions and grants.

import { waitingConversationListSchema } from '@pixel-scientists/grants/contracts';
import type {
  WaitingConversation,
  WaitingConversationList,
} from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok, SESSION } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { uuid } from './fixtures.ts';

setUpConsoleTests();

const LIST = 'GET /console/waiting-conversations';
const MINE = `${LIST}?officer=me`;
const PAGE = '/northfield/messages-waiting';

const waiting = (n: number, change: Partial<WaitingConversation> = {}): WaitingConversation => ({
  id: uuid(100 + n),
  submissionId: uuid(200 + n),
  subject: 'Second quarter report',
  with: null,
  applicant: 'Low Fellgate Young Carers',
  programme: 'Community Grants',
  unreadCount: 1,
  heldCount: 0,
  waitingSince: '2026-12-20T10:00:00.000Z',
  officer: null,
  ...change,
});

const list = (
  conversations: WaitingConversation[],
  change: Partial<WaitingConversationList> = {},
): WaitingConversationList =>
  waitingConversationListSchema.parse({
    conversations,
    counts: { all: conversations.length, mine: 0 },
    page: 1,
    pages: 1,
    ...change,
  });

const open = (routes: Parameters<typeof stubApi>[0], path = PAGE) => {
  const sent = stubApi({ [SESSION]: ok(consoleSession()), ...routes });
  openConsole(path);
  return sent;
};

const cards = async () =>
  within(
    await screen.findByRole('list', { name: 'Conversations, longest waiting first' }),
  ).getAllByRole('link');

describe('the messages waiting', () => {
  it('says whose each is, why it waits and who looks after it, and leads to it', async () => {
    const sent = open({
      [LIST]: ok(
        list([
          waiting(1, { unreadCount: 2, heldCount: 1 }),
          waiting(2, {
            subject: 'Bank details',
            with: { personId: uuid(9), name: 'Priya Shah' },
            applicant: '',
            unreadCount: 0,
            heldCount: 1,
            officer: { membershipId: uuid(8), name: 'Callum Reid' },
          }),
        ]),
      ),
    });

    const [first, second] = await cards();
    expect(first?.textContent).toContain('Low Fellgate Young Carers, Community Grants');
    expect(first?.textContent).toContain('2 new');
    expect(first?.textContent).toContain('1 to check');
    expect(first?.textContent).toMatch(
      /Waiting since 20 December 2026.* · Nobody looks after it yet/,
    );
    expect(first?.getAttribute('href')).toBe(
      `/northfield/submissions/${uuid(201)}/conversations/${uuid(101)}`,
    );
    // An individual whose record was erased has no name, so the programme stands alone.
    expect(second?.textContent).toMatch(/^Community Grants1 to check/);
    expect(second?.textContent).toContain('Bank details (Priya Shah only)');
    expect(second?.textContent).toContain('Looked after by Callum Reid');
    expect(second?.textContent).not.toContain('new');
    expect(screen.getByText('2 conversations, the longest waiting first')).toBeTruthy();
    // The list alone is read: opening a conversation is what is recorded.
    expect(sent.filter(({ key }) => key.includes('/submissions/'))).toEqual([]);
  });

  it('keeps to what the member looks after, in the address, and says what else waits', async () => {
    const user = userEvent.setup();
    open({
      [LIST]: ok(list([waiting(1), waiting(2)], { counts: { all: 2, mine: 0 } })),
      [MINE]: ok(list([], { counts: { all: 2, mine: 0 } })),
    });
    await cards();
    const only = screen.getByRole('checkbox', { name: 'Only mine' });
    await user.click(only);

    expect(await screen.findByText('Nothing is waiting on yours')).toBeTruthy();
    expect(screen.getByText(/2 conversations are waiting on somebody else’s\./)).toBeTruthy();
    expect(window.location.search).toBe('?officer=me');
    expect(document.activeElement).toBe(only);

    await user.click(only);
    expect(await cards()).toHaveLength(2);
    expect(window.location.search).toBe('');
  });

  it('turns its pages, keeping the filter', async () => {
    open(
      {
        [`${MINE}&page=2`]: ok(
          list([waiting(1)], { counts: { all: 130, mine: 101 }, page: 2, pages: 3 }),
        ),
      },
      `${PAGE}?officer=me&page=2`,
    );
    expect(await screen.findByText('101 of the 130 waiting, the longest first')).toBeTruthy();
    const pages = within(screen.getByRole('navigation', { name: 'Pages of conversations' }));
    expect(pages.getByRole('link', { name: 'Previous page' }).getAttribute('href')).toBe(
      `${PAGE}?officer=me`,
    );
    expect(pages.getByRole('link', { name: 'Next page' }).getAttribute('href')).toBe(
      `${PAGE}?officer=me&page=3`,
    );
  });

  it('says when nothing waits, and when it could not look', async () => {
    let down = true;
    open({ [LIST]: () => (down ? problem(500, 'Down.') : ok(list([]))) });
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('Nothing is waiting')).toBeNull();
    down = false;
    await userEvent.click(again);
    expect(await screen.findByText('Nothing is waiting')).toBeTruthy();
  });

  it('is not open to a member who cannot read submissions', async () => {
    const sent = open({ [SESSION]: ok(consoleSession({ roles: ['reviewer'] })) });
    expect(await screen.findByText('You cannot view submissions')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith(LIST))).toEqual([]);
  });

  it.each(['submissions', 'grants'])(
    'is a button on the list of %s while something waits',
    async (page) => {
      open(
        { [LIST]: ok(list([waiting(1)], { counts: { all: 4, mine: 1 } })) },
        `/northfield/${page}`,
      );
      const link = await screen.findByRole('link', { name: 'Messages waiting (4)' });
      expect(link.getAttribute('href')).toBe(PAGE);
    },
  );
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The mailing service page (ADR 0131): what is said before a link is made,
// the key that is typed once and never shown, how many would go before
// anybody does, and what a member who only reads can and cannot do.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = '2026-11-01T09:00:00.000Z';
const LIST = uuid(1);
const SHARE = uuid(2);
const PATH = '/northfield/communications/mailing-service';
/** Joined as it runs, so nothing here looks like a real key to a scanner. */
const KEY = ['0123456789abcdef'.repeat(2), 'us21'].join('-');

const noOne = {
  toDo: 0,
  waiting: 0,
  sent: 0,
  left: 0,
  bounced: 0,
  stopped: 0,
  away: 0,
  refused: 0,
  replaced: 0,
  erased: 0,
  untagged: 0,
};
const none = {
  link: null,
  audiences: [],
  shares: [],
  counts: noOne,
  owed: { toDelete: 0, toStop: 0 },
  cannotLink: null,
};
const link = {
  id: uuid(3),
  service: 'mailchimp',
  accountName: 'Northfield Trust',
  audienceId: 'a1b2c3d4e5' as string | null,
  audienceName: 'Newsletter' as string | null,
  purpose: 'future_funding' as string | null,
  status: 'working',
  problem: null as string | null,
  keyChangedAt: stamp,
  syncedAt: stamp as string | null,
  createdAt: stamp,
  endedAt: null as string | null,
};
const share = {
  id: SHARE,
  audience: { kind: 'list', id: LIST },
  name: 'Newsletter readers',
  tag: 'Readers',
  people: 9,
  problem: null,
  createdAt: stamp,
};
const linked = { ...none, link, shares: [share], counts: { ...noOne, sent: 9, left: 1 } };
const person = {
  id: uuid(4),
  personId: uuid(5),
  name: 'Bryn Synthetic',
  current: true,
  state: 'left',
  code: 'agreed_since',
  tags: [],
  toDo: false,
  sentAt: stamp,
  updatedAt: stamp,
};

const api = {
  overview: 'GET /console/mailing-service',
  link: 'POST /console/mailing-service',
  audience: 'PUT /console/mailing-service/audience',
  estimate: 'POST /console/mailing-service/estimate',
  shares: 'POST /console/mailing-service/shares',
  people: 'GET /console/mailing-service/people',
};

const stub = (
  answers: Parameters<typeof stubApi>[0],
  role: 'programme_manager' | 'analyst' = 'programme_manager',
) =>
  stubApi({
    'GET /auth/session': ok(consoleSession({ roles: [role], modules: ['grants', 'engage'] })),
    'GET /console/mailing-audiences': ok({
      lists: [{ id: LIST, name: 'Newsletter readers' }],
      segments: [],
      forms: [],
      purposes: [{ key: 'future_funding', label: 'Future funding opportunities', archived: false }],
    }),
    [api.people]: ok({ people: [person], nextCursor: null }),
    ...answers,
  });

describe('the mailing service page', () => {
  it('says where Mailchimp keeps people before it takes a key, and hides the key', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [api.overview]: ok(none),
      [api.link]: ok({
        ...none,
        link: { ...link, audienceId: null, audienceName: null, purpose: null, syncedAt: null },
        audiences: [{ id: 'a1b2c3d4e5', name: 'Newsletter', people: 12 }],
      }),
      [api.audience]: ok({ ...linked, shares: [], counts: noOne }),
    });
    openConsole(PATH);
    expect(
      await screen.findByText("Mailchimp keeps people's details in the United States"),
    ).toBeTruthy();
    const key = screen.getByLabelText('API key');
    expect(key.getAttribute('type')).toBe('password');
    await user.type(key, KEY);
    await user.click(screen.getByRole('button', { name: 'Link Mailchimp' }));

    await user.selectOptions(await screen.findByLabelText('Audience in Mailchimp'), 'a1b2c3d4e5');
    await user.selectOptions(
      screen.getByLabelText('What people must have agreed to hear about'),
      'future_funding',
    );
    await user.click(screen.getByRole('button', { name: 'Save and carry on' }));
    expect(await screen.findByText('Nobody is sent yet')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(sent.find(({ key: route }) => route === api.link)?.body).toEqual({
      service: 'mailchimp',
      apiKey: KEY,
    });
  });

  it('says how many would go, and why the rest would not, before anybody does', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [api.overview]: ok({ ...linked, shares: [], counts: noOne }),
      [api.estimate]: ok({ people: 14, allowed: 9, notAgreed: 4, noAddress: 1 }),
      [api.shares]: ok(linked),
    });
    openConsole(PATH);
    await user.click(await screen.findByRole('button', { name: 'Send a list or segment' }));
    const dialog = screen.getByRole('dialog', { name: 'Send people to Mailchimp' });
    await user.selectOptions(within(dialog).getByLabelText('Who to send'), `list:${LIST}`);
    await waitFor(() => {
      expect(within(dialog).getByRole('status').textContent).toBe(
        '9 people would go, leaving out 4 people who have not agreed and 1 person with no email address.',
      );
    });
    expect(within(dialog).getByLabelText<HTMLInputElement>('Tag in Mailchimp').value).toBe(
      'Newsletter readers',
    );
    expect(sent.some(({ key }) => key === api.shares)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Start sending' }));
    expect(await screen.findByText('People are on their way.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.shares)?.body).toEqual({
      audience: { kind: 'list', id: LIST },
      tag: 'Newsletter readers',
    });
  });

  it('shows a member who only reads who went and who left, with nothing to change', async () => {
    stub({ [api.overview]: ok(linked) }, 'analyst');
    openConsole(PATH);
    const row = await screen.findByRole('row', { name: /Bryn Synthetic/ });
    expect(row.textContent).toContain('Only they can sign up there again');
    for (const name of ['Send a list or segment', 'Stop sending', 'End the link', 'Update now']) {
      expect(screen.queryByRole('button', { name: new RegExp(name) })).toBeNull();
    }
  });

  it('says what stopped the link, and takes a new key', async () => {
    stub({
      [api.overview]: ok({
        ...linked,
        link: { ...link, status: 'stopped', problem: 'key_refused' },
      }),
    });
    openConsole(PATH);
    expect(await screen.findByText('The link to Mailchimp has stopped')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enter a new key' })).toBeTruthy();
  });

  it('says that unsubscribes are not crossing, and what ending it now would leave behind', async () => {
    const user = userEvent.setup();
    stub({
      [api.overview]: ok({
        ...linked,
        link: { ...link, status: 'stopped', problem: 'key_refused' },
        owed: { toDelete: 1, toStop: 0 },
      }),
    });
    openConsole(PATH);
    expect(
      await screen.findByText(/an unsubscribe on one side does not reach the other/),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'End the link' }));
    expect(
      screen.getByRole('dialog', { name: 'End the link to Mailchimp?' }).textContent,
    ).toContain('Still in Mailchimp: 1 person erased here.');
  });

  it('says who an ended link left behind there', async () => {
    stub({
      [api.overview]: ok({
        ...linked,
        shares: [],
        link: { ...link, status: 'ended', problem: 'key_refused', endedAt: stamp },
        owed: { toDelete: 1, toStop: 2 },
      }),
      [api.people]: ok({
        people: [{ ...person, name: null, current: false, state: 'erased', code: 'not_deleted' }],
        nextCursor: null,
      }),
    });
    openConsole(PATH);
    expect(
      await screen.findByText(
        /Still in Mailchimp: 1 person erased here and 2 people who should be unsubscribed/,
      ),
    ).toBeTruthy();
    expect((await screen.findByRole('row', { name: /No name on record/ })).textContent).toContain(
      'Not deleted there',
    );
  });

  it('says who a campaign to the whole audience would also reach', async () => {
    stub({ [api.overview]: ok({ ...linked, counts: { ...linked.counts, untagged: 3 } }) });
    openConsole(PATH);
    expect(await screen.findByText(/also reaches the 3 people there with no tag/)).toBeTruthy();
  });

  it('takes no key on a demo anyone can sign in to', async () => {
    const user = userEvent.setup();
    stub({ [api.overview]: ok({ ...none, cannotLink: 'demo' }) });
    openConsole(PATH);
    await user.click(await screen.findByLabelText('Mailchimp'));
    expect(screen.getByText("Mailchimp can't be linked here")).toBeTruthy();
    expect(screen.queryByLabelText('API key')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Link Mailchimp' }).disabled).toBe(
      true,
    );
  });

  it('shows what was wrong beside the field it is about', async () => {
    const user = userEvent.setup();
    stub({
      [api.overview]: ok(none),
      [api.link]: problem(400, 'Check the fields.', [
        { field: 'body.apiKey', message: 'Enter the API key as Mailchimp shows it.' },
      ]),
    });
    openConsole(PATH);
    await user.type(await screen.findByLabelText('API key'), 'nonsense');
    await user.click(screen.getByRole('button', { name: 'Link Mailchimp' }));
    expect(await screen.findByRole('alert', { name: 'There is a problem' })).toBeTruthy();
    expect(screen.getByLabelText('API key').getAttribute('aria-invalid')).toBe('true');
  });
});

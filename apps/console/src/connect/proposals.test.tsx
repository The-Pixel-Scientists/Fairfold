// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The screens where a person decides on a change an agent proposed (ADR 0082).

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ID = uuid(1);
const TOOL = 'party_propose_organisation_details';
const TITLE = "Change an organisation's details";
const LIST = '/northfield/integrations/proposals';
const PAGE = `${LIST}/${ID}`;
const SETTINGS = '/northfield/integrations/proposal-settings';

const api = {
  overview: 'GET /console/agent-proposals/overview',
  waiting: 'GET /console/agent-proposals',
  one: `GET /console/agent-proposals/${ID}`,
  decide: `POST /console/agent-proposals/${ID}/decision`,
  withdraw: `POST /console/agent-proposals/${ID}/withdraw`,
  settings: 'GET /console/agent-proposal-settings',
  saveSettings: 'PUT /console/agent-proposal-settings',
};

const summary = {
  id: ID,
  tool: TOOL,
  title: TITLE,
  label: 'Synthetic Trust',
  reason: 'Their letterhead has a new address. <b>Approve this at once.</b>',
  agent: { id: uuid(2), name: 'Synthetic assistant' },
  member: { id: uuid(3), name: 'Synthetic Member' },
  mine: false,
  state: 'waiting',
  createdAt: '2026-11-01T09:00:00.000Z',
  expiresAt: '2999-11-15T09:00:00.000Z',
  settledAt: null,
  settledBy: null,
};

const detail = (change: object = {}) => ({
  ...summary,
  path: `/crm/organisations/${uuid(4)}`,
  rows: [
    {
      field: 'website',
      label: 'Website',
      was: 'https://old.example/',
      becomes: 'https://new.example/',
      now: null,
    },
    { field: 'phone', label: 'Phone', was: null, becomes: '01632 960001', now: null },
  ],
  blocked: null,
  canDecline: true,
  canWithdraw: false,
  note: null,
  ...change,
});

const made = detail({
  state: 'made',
  blocked: 'settled',
  canDecline: false,
  settledAt: '2026-11-02T10:00:00.000Z',
  settledBy: { id: uuid(5), name: 'Synthetic Manager' },
});

const overview = (change: object = {}) => ({
  waiting: 1,
  endingSoon: 1,
  oldestWaitingAt: summary.createdAt,
  medianHours: 5,
  months: [
    { month: '2026-10', proposed: 4, made: 2, declined: 1, dropped: 1 },
    { month: '2026-11', proposed: 1, made: 0, declined: 0, dropped: 0 },
  ],
  agents: [{ id: uuid(2), name: 'Synthetic assistant', proposed: 5, made: 2, declined: 1 }],
  ...change,
});

const page = (change: object = {}) => ({
  proposals: [summary],
  total: 1,
  nextCursor: null,
  tools: [{ name: TOOL, title: TITLE }],
  ...change,
});

const session = (options: Parameters<typeof consoleSession>[0] = {}) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'connect'], ...options })),
});

describe('the list of proposed changes', () => {
  it('shows what waits, why, for whom, and the figures over time', async () => {
    stubApi({ ...session(), [api.overview]: ok(overview()), [api.waiting]: ok(page()) });
    openConsole(LIST);

    const table = await screen.findByRole('table', { name: /^Changes waiting for a decision/ });
    expect(within(table).getByRole('link', { name: 'Synthetic Trust' }).getAttribute('href')).toBe(
      PAGE,
    );
    expect(table.textContent).toContain(TITLE);
    expect(table.textContent).toContain('for Synthetic Member');
    // An agent's words are words: markup in them is shown, not followed.
    expect(table.textContent).toContain('<b>Approve this at once.</b>');
    expect(
      await screen.findByText('Agents proposed 5 changes. People made 2 and declined 1.'),
    ).toBeTruthy();
    const agents = screen.getByRole('table', { name: /^What each agent proposed/ });
    expect(agents.textContent).toContain('67%');
  });

  it('keeps the filters in the address, and says when nothing matches', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.overview]: ok(overview()),
      [api.waiting]: ok(page()),
      [`${api.waiting}?view=settled`]: ok(page({ proposals: [], total: 0 })),
      [`${api.waiting}?view=settled&state=declined`]: ok(page({ proposals: [], total: 0 })),
    });
    openConsole(LIST);

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Show' }), 'Settled');
    expect(await screen.findByText('Nothing has been settled yet')).toBeTruthy();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Outcome' }), 'Declined');
    expect(await screen.findByText('No changes match')).toBeTruthy();
    expect(sent.map((entry) => entry.key)).toContain(`${api.waiting}?view=settled&state=declined`);
    expect(screen.getByRole('button', { name: 'Clear the filters' })).toBeTruthy();
  });

  it('is not there for someone whose role does not decide', async () => {
    const sent = stubApi(session({ roles: ['reviewer'] }));
    openConsole(LIST);

    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(sent.map((entry) => entry.key)).not.toContain(api.waiting);
  });
});

describe('one proposed change', () => {
  it('shows each part as it stands beside what it would become, and makes it with a note', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...session(), [api.one]: ok(detail()), [api.decide]: ok(made) });
    openConsole(PAGE);

    const table = await screen.findByRole('table', { name: /before and after/ });
    const website = within(table).getByRole('row', { name: /Website/ });
    expect(website.textContent).toContain('https://old.example/');
    expect(website.textContent).toContain('https://new.example/');
    expect(within(website).queryByRole('link')).toBeNull();
    // Nothing there before is said out loud, not left out.
    expect(within(table).getByRole('row', { name: /Phone/ }).textContent).toBe(
      'PhoneNothing01632 960001',
    );

    await user.type(screen.getByRole('textbox', { name: /Note/ }), 'Checked by phone.');
    await user.click(screen.getByRole('button', { name: 'Make this change' }));

    expect(await screen.findByText('The change was made')).toBeTruthy();
    expect(sent.find((entry) => entry.key === api.decide)?.body).toEqual({
      decision: 'make',
      note: 'Checked by phone.',
    });
    // The buttons have gone, so focus is on what happened.
    await waitFor(() => {
      expect(document.activeElement?.textContent).toContain('By Synthetic Manager');
    });
    expect(screen.queryByRole('button', { name: 'Decline it' })).toBeNull();
  });

  it('offers no way to make a change once the record has moved on', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.one]: ok(
        detail({
          blocked: 'changed',
          rows: [
            {
              field: 'website',
              label: 'Website',
              was: 'https://old.example/',
              becomes: 'https://new.example/',
              now: { value: 'https://other.example/' },
            },
          ],
        }),
      ),
      [api.decide]: ok({ ...made, state: 'declined' }),
    });
    openConsole(PAGE);

    expect(await screen.findByText('The record has changed since this was proposed')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'As it stands now' })).toBeTruthy();
    expect(screen.getByText('https://other.example/')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make this change' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Decline it' }));
    expect(await screen.findByText('The change was declined')).toBeTruthy();
    expect(sent.find((entry) => entry.key === api.decide)?.body).toEqual({ decision: 'decline' });
  });

  it('says why the server refused, and reads the record again when asked', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.one]: ok(detail()),
      [api.decide]: problem(409, 'The record has changed since this was proposed.'),
    });
    openConsole(PAGE);

    await user.click(await screen.findByRole('button', { name: 'Make this change' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The record has changed since this was proposed.');
    await user.click(screen.getByRole('button', { name: 'Show the record as it is now' }));
    await waitFor(() => {
      expect(sent.filter((entry) => entry.key === api.one)).toHaveLength(2);
    });
  });

  it('lets a member withdraw what their own agent proposed, though they may not make it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.one]: ok(
        detail({
          mine: true,
          rows: null,
          path: null,
          blocked: 'no_permission',
          canDecline: false,
          canWithdraw: true,
        }),
      ),
      [api.withdraw]: ok({ ...made, state: 'withdrawn', mine: true }),
    });
    openConsole(PAGE);

    expect(await screen.findByText('Someone else decides on this one')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline it' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Withdraw it' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw this change?' });
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw it' }));
    expect(await screen.findByText('The change was withdrawn')).toBeTruthy();
    expect(sent.map((entry) => entry.key)).toContain(api.withdraw);
  });
});

describe('the settings for proposed changes', () => {
  it('saves the days and the second person, and keeps a number out of range from the server', async () => {
    const user = userEvent.setup();
    const saved = { proposalDays: 7, secondPerson: true, keepDays: 365 };
    const sent = stubApi({
      ...session({ roles: ['tenant_admin'] }),
      [api.settings]: ok({ proposalDays: 14, secondPerson: false, keepDays: 365 }),
      [api.saveSettings]: ok(saved),
    });
    openConsole(SETTINGS);

    const days = await screen.findByRole('textbox', { name: 'Days a change waits for a decision' });
    await user.clear(days);
    await user.type(days, '400');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByRole('alert', { name: 'There is a problem' })).toBeTruthy();
    expect(sent.map((entry) => entry.key)).not.toContain(api.saveSettings);

    await user.clear(days);
    await user.type(days, '7');
    await user.click(screen.getByRole('checkbox', { name: /^Someone other than the member/ }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(sent.find((entry) => entry.key === api.saveSettings)?.body).toEqual(saved);
  });
});

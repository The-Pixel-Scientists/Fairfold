// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readyModuleIds } from '@pixel-scientists/domain/platform';
import { describe, expect, it, vi } from 'vitest';

import { eastmere, consoleSession, northfield, problem, stubApi } from '../testing/api.ts';
import { expectTitle, openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { openFunder } from './openFunder.ts';
import { groupedItems, navigationItems, visibleItems } from './navigation.ts';

vi.mock('./openFunder.ts', () => ({ openFunder: vi.fn() }));

setUpConsoleTests();

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const session = (body: unknown) => ({ 'GET /auth/session': { status: 200, body } });
const SWITCH = 'POST /auth/switch-tenant';

describe('visibleItems', () => {
  const items = [
    { to: '/', label: 'Programmes', opens: [{ to: '/', any: ['grants.programmes.manage'] }] },
    { to: '/team', label: 'Team', opens: [{ to: '/team', any: ['platform.members.manage'] }] },
    {
      to: '/reviews',
      label: 'Reviews',
      opens: [{ to: '/reviews', any: ['grants.reviews.score'] }],
    },
  ] as const;

  it('keeps only the items whose permission the session holds', () => {
    expect(
      visibleItems({ permissions: ['grants.reviews.score', 'platform.members.manage'] }, items).map(
        ({ label }) => label,
      ),
    ).toEqual(['Team', 'Reviews']);
    expect(visibleItems({ permissions: [] }, items)).toEqual([]);
  });

  it('leads to the first page the member may read, and says what it is where that helps', () => {
    const team = [
      {
        to: '/team',
        label: 'Team',
        opens: [
          { to: '/team', any: ['platform.members.manage'] },
          { to: '/teams', any: ['platform.teams.manage'], label: 'Teams' },
          { to: '/team/roles', any: ['platform.audit.read'], also: 'platform.tasks.use' },
        ],
      },
    ] as const;
    const first = (...permissions: string[]) =>
      visibleItems({ permissions }, team).map(({ to, label, section }) => ({ to, label, section }));
    expect(first('platform.teams.manage', 'platform.members.manage')).toEqual([
      { to: '/team', label: 'Team', section: '/team' },
    ]);
    expect(first('platform.teams.manage')).toEqual([
      { to: '/teams', label: 'Teams', section: '/teams' },
    ]);
    expect(first('platform.audit.read')).toEqual([]);
    // A page inside the tool still marks the tool's link on every page of it.
    expect(first('platform.audit.read', 'platform.tasks.use')).toEqual([
      { to: '/team/roles', label: 'Team', section: '/team' },
    ]);
  });

  it('keeps an item that has two permissions for a session that holds either', () => {
    const data = [
      {
        to: '/data',
        label: 'Data',
        opens: [{ to: '/data', any: ['platform.warehouse.export', 'grants.data.export'] }],
      },
    ] as const;
    for (const permissions of [['platform.warehouse.export'], ['grants.data.export']]) {
      expect(visibleItems({ permissions }, data)).toHaveLength(1);
    }
    expect(visibleItems({ permissions: ['platform.audit.read'] }, data)).toEqual([]);
  });

  it('gives every console page the permission that opens it', () => {
    for (const { opens } of navigationItems) {
      expect(opens.length).toBeGreaterThan(0);
      for (const { any } of opens) expect(any.length).toBeGreaterThan(0);
    }
  });
});

describe('groupedItems', () => {
  const all = {
    permissions: navigationItems.flatMap(({ opens }) => opens.flatMap(({ any }) => any)),
    modules: readyModuleIds,
  };

  it('groups the menu into the shipped sections by job, leaving out empty ones', () => {
    const groups = groupedItems(all, visibleItems(all));
    expect(groups.map(({ name }) => name)).toEqual([
      'Grant-making',
      'Relationships',
      'Insight',
      'Running the organisation',
      'Administration',
    ]);
    expect(groups[0]?.items.map(({ label }) => label)).toContain('Submissions');
    expect(groups.at(-1)?.items.map(({ label }) => label)).toContain('Settings');
  });

  it('follows the funder’s own names, order and placements', () => {
    const navigation = {
      sections: [
        { key: 'admin', name: 'Ops' },
        { key: 'grant_making', name: null },
      ],
      pages: [{ page: 'team', section: 'grant_making' }],
    } as const;
    const groups = groupedItems({ ...all, navigation }, visibleItems(all));
    expect(groups.map(({ name }) => name)).toEqual(['Ops', 'Grant-making']);
    expect(groups[1]?.items.map(({ label }) => label)).toContain('Team');
    expect(groups[0]?.items.map(({ label }) => label)).toContain('Settings');
    expect(groups[0]?.items.map(({ label }) => label)).toContain('Approvals');
  });

  it('gives every menu link a page of the layout', () => {
    for (const item of navigationItems) expect(item.page).toBeDefined();
  });
});

describe('the console shell', () => {
  it('shows the funder, who is signed in, and the pages their permissions open', async () => {
    stubApi(session(consoleSession()));
    openConsole('/northfield/programmes');

    await heading('Programmes');

    const banner = screen.getByRole('banner');
    expect(within(banner).getByText('Northfield Foundation')).toBeTruthy();
    // Who is signed in opens the account links on a wide screen.
    expect(
      within(banner).getByRole('button', { name: 'ada@example.org, your account' }),
    ).toBeTruthy();
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    expect(within(navigation).getByRole('list', { name: 'Grant-making' })).toBeTruthy();
    const link = within(navigation).getByRole('link', { name: 'Programmes' });
    expect(link.getAttribute('href')).toBe('/northfield/programmes');
    expect(link.getAttribute('aria-current')).toBe('page');
    await expectTitle('Programmes – Fairfold console');
  });

  it('names who is signed in where their record has a name, with the address beside it', async () => {
    const named = consoleSession();
    stubApi(session({ ...named, user: { ...named.user, name: 'Ada Lovelace' } }));
    openConsole('/northfield/programmes');

    await heading('Programmes');
    const who = within(screen.getByRole('banner')).getByRole('button', {
      name: 'Ada Lovelace, your account',
    });
    expect(who.getAttribute('title')).toBe('ada@example.org');
  });

  it('opens the account links from the name, and closes them on Escape with focus back on it', async () => {
    const user = userEvent.setup();
    stubApi(session(consoleSession()));
    openConsole('/northfield/programmes');
    await heading('Programmes');

    const who = screen.getByRole('button', { name: 'ada@example.org, your account' });
    expect(who.getAttribute('aria-expanded')).toBe('false');
    await user.click(who);
    expect(who.getAttribute('aria-expanded')).toBe('true');
    const list = document.getElementById(who.getAttribute('aria-controls') ?? '');
    expect(list).not.toBeNull();
    if (list === null) return;
    expect(within(list).getByRole('link', { name: 'Account security' })).toBeTruthy();
    expect(within(list).getByRole('button', { name: 'Sign out' })).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(who.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(who);

    await user.click(who);
    await user.click(screen.getByRole('main'));
    expect(who.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens search from a button on a phone, with the cursor in the box', async () => {
    const user = userEvent.setup();
    stubApi(session(consoleSession({ roles: ['programme_manager'] })));
    openConsole('/northfield/programmes');
    await heading('Programmes');

    const opener = screen.getByRole('button', { name: 'Open search' });
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    await user.click(opener);
    expect(screen.getByRole('button', { name: 'Close search' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Search' }));
  });

  it('leaves out pages the person has no permission for, and keeps the ones they have', async () => {
    stubApi({
      ...session(consoleSession({ roles: ['reviewer'] })),
      'GET /console/reviews': { status: 200, body: { reviews: [] } },
    });
    openConsole('/northfield/');

    // Everyone lands on the home page, which shows only what they may do.
    await heading('Home');
    expect(await screen.findByText('Nothing is waiting for you')).toBeTruthy();

    const navigation = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(navigation)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Home', 'My reviews']);
    expect(screen.getByRole('main')).toBeTruthy();
  });

  it('has no navigation when no page is open to the person', async () => {
    stubApi(session(consoleSession({ roles: [] })));
    openConsole('/northfield/');

    await heading('Home');

    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    expect(screen.getByRole('main')).toBeTruthy();
  });

  it('has no switch for a person with one funder', async () => {
    stubApi(session(consoleSession()));
    openConsole('/northfield/programmes');
    await heading('Programmes');

    expect(screen.queryByRole('button', { name: 'Switch organisation' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });
});

describe('switching funder', () => {
  const both = consoleSession({ memberships: [northfield, eastmere] });

  it('lists the other funders, from the keyboard, and not the current one', async () => {
    const user = userEvent.setup();
    stubApi(session(both));
    openConsole('/northfield/programmes');
    await heading('Programmes');

    screen.getByRole('button', { name: 'Switch organisation' }).focus();
    await user.keyboard('{Enter}');

    const dialog = await screen.findByRole('dialog', { name: 'Switch organisation' });
    expect(
      within(dialog)
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
    ).toEqual(['Switch to Eastmere Trust', 'Cancel']);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Switch organisation' }),
    );
  });

  it('asks the API to switch, then opens the new funder address', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(both),
      [SWITCH]: {
        status: 200,
        body: consoleSession({ active: eastmere, memberships: [northfield, eastmere] }),
      },
    });
    openConsole('/northfield/programmes');
    await heading('Programmes');

    await user.click(screen.getByRole('button', { name: 'Switch organisation' }));
    await user.click(await screen.findByRole('button', { name: 'Switch to Eastmere Trust' }));

    await waitFor(() => {
      expect(openFunder).toHaveBeenCalledWith('eastmere');
    });
    expect(sent.find(({ key }) => key === SWITCH)?.body).toEqual({ membershipId: eastmere.id });
  });

  it('says what went wrong, and stays, when the switch is refused', async () => {
    const user = userEvent.setup();
    stubApi({ ...session(both), [SWITCH]: problem(403, 'You cannot switch to this funder.') });
    vi.mocked(openFunder).mockClear();
    openConsole('/northfield/programmes');
    await heading('Programmes');

    await user.click(screen.getByRole('button', { name: 'Switch organisation' }));
    await user.click(await screen.findByRole('button', { name: 'Switch to Eastmere Trust' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('You cannot switch to this funder.');
    expect(openFunder).not.toHaveBeenCalled();
  });
});

describe('a signed-in person who is not working for this funder', () => {
  it('is told they have no access, and can switch to a funder they belong to, or sign out', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(consoleSession({ active: null, memberships: [eastmere] })),
      'POST /auth/sign-out': { status: 204 },
    });
    openConsole('/northfield/');

    await heading('You do not have access to northfield');

    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Switch to Eastmere Trust' })).toBeTruthy();
    await expectTitle('Home – Fairfold console');
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await heading('You have signed out');
    expect(sent.map(({ key }) => key)).toContain('POST /auth/sign-out');
  });

  it('offers another persona on a demo, where no one is invited', async () => {
    stubApi(session(consoleSession({ active: null, memberships: [eastmere] })));
    window.sessionStorage.setItem('tps.demo-tab', '1');
    try {
      openConsole('/northfield/');
      const link = await screen.findByRole('link', { name: 'Choose another persona' });
      expect(link.getAttribute('href')).toBe('/');
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    } finally {
      window.sessionStorage.removeItem('tps.demo-tab');
    }
  });

  it('says so when they have no funder at all', async () => {
    stubApi(session(consoleSession({ active: null, memberships: [] })));
    openConsole('/northfield/');

    await heading('You do not have access to northfield');

    expect(screen.queryByRole('button', { name: /Switch to/ })).toBeNull();
    expect(screen.getByText(/ask its administrator to invite you/)).toBeTruthy();
    expect(screen.getByText(/open the link in your invitation email to accept it/)).toBeTruthy();
  });

  it('offers to switch when they belong to this funder but are working for another', async () => {
    stubApi(session(consoleSession({ active: eastmere, memberships: [northfield, eastmere] })));
    openConsole('/northfield/');

    await heading('Switch to Northfield Foundation');

    expect(screen.getByRole('button', { name: 'Switch to Northfield Foundation' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /do not have access/ })).toBeNull();
  });
});

describe('addresses outside a funder', () => {
  it('tells someone at the root to use their organisation’s link', async () => {
    openConsole('/');

    expect(await heading("Use your organisation's link")).toBeTruthy();
    await expectTitle("Use your organisation's link – Fairfold console");
    expect(screen.getByText(/open the link you were given/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });

  it('says a page is not found for something that is not a funder slug', async () => {
    openConsole('/Not_A_Funder/sign-in');

    expect(await heading('Page not found')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to the home page' }).getAttribute('href')).toBe(
      '/',
    );
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Funding Map's screens at work: what each sends, and what each refuses
// to do. How they look is checked by e2e/atlas-accessibility.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi as stub } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '/northfield/funding-map';
const API = '/console/funding-map';
const STAMP = '2026-11-03T09:00:00.000Z';

/** When something nobody has saved yet last changed. */
const NEVER = '1970-01-01T00:00:00.000Z';
const stale = { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } };
/** The copy each save said it was made from. */
const openedAts = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));

const THEME = uuid(1);
const GAP = uuid(2);
const FUNDER = uuid(3);
const OWNER = uuid(4);
const LOOKING = uuid(5);
const ACTED = uuid(6);
const VIEW = uuid(7);

const session = (role: 'tenant_admin' | 'programme_manager' | 'reviewer' = 'tenant_admin') => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'atlas'], roles: [role] })),
});

const years = {
  from: { year: 2022, name: '2022/23' },
  to: { year: 2026, name: '2026/27' },
};
const row = (key: string, label: string, grants: number, amountMinor: number) => ({
  key,
  label,
  grants,
  amountMinor,
  ownGrants: 1,
  ownAmountMinor: 500_000,
});
const facts = {
  by: 'place',
  rows: [
    row('E12000001', 'North East', 3, 4_500_000),
    row('S92000003', 'Scotland', 9, 90_000_000),
    row('unknown', 'Place not known', 1, 100_000),
  ],
  moreRows: 0,
  total: { grants: 13, amountMinor: 94_600_000, ownGrants: 3, ownAmountMinor: 1_500_000 },
  currency: 'GBP',
  ...years,
  otherCurrency: 1,
  ownOtherCurrency: 0,
  hasOwn: true,
  credits: [
    {
      title: 'Example open grants',
      credit: 'Contains made-up data.',
      licence: 'Example licence',
      licenceUrl: 'https://example.org/licence',
      loadedAt: STAMP,
    },
  ],
};
const themes = {
  themes: [
    {
      id: THEME,
      name: 'Digital inclusion',
      description: null,
      words: ['digital', 'internet'],
      archived: false,
      updatedAt: STAMP,
      grants: 4,
    },
  ],
};
const settings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  years: 5,
  fewGrants: 3,
  sizeEdges: [100_000, 1_000_000],
  ownFunder: null,
  currency: 'GBP',
};
const gapSummary = {
  id: GAP,
  title: 'Little help to get online',
  place: 'E12000001',
  theme: { id: THEME, name: 'Digital inclusion' },
  stage: { id: LOOKING, name: 'Looking into it', closes: false },
  owner: null,
  reviewOn: null,
  reviewDue: false,
  notedAt: STAMP,
};
const figures = { grants: 1, amountMinor: 1_000_000, ownGrants: 0, ownAmountMinor: 0 };
const gap = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  ...gapSummary,
  why: null,
  notedBy: 'Ada Example',
  currency: 'GBP',
  ...years,
  then: figures,
  now: { ...figures, grants: 3 },
  since: null,
  closedAt: null,
  notes: [],
};
const stages = {
  stages: [
    {
      id: LOOKING,
      name: 'Looking into it',
      closes: false,
      archived: false,
      updatedAt: STAMP,
      gaps: 1,
    },
    { id: ACTED, name: 'Acted on', closes: true, archived: false, updatedAt: STAMP, gaps: 0 },
  ],
};
const mapReads = {
  [`GET ${API}/facts`]: ok(facts),
  [`GET ${API}/themes`]: ok(themes),
  [`GET ${API}/settings`]: ok(settings),
  [`GET ${API}/views`]: ok({ views: [] }),
};

/** The map's reads carry their choices in the address, and each is answered whatever it asks. */
const stubApi = (handlers: Parameters<typeof stub>[0]) =>
  stub(
    new Proxy(handlers, {
      get: (all, key) => all[String(key)] ?? all[String(key).replace(/\?.*$/, '')],
    }),
  );

type Sent = ReturnType<typeof stubApi>;
const bodyOf = (sent: Sent, key: string) => sent.find((request) => request.key === key)?.body;
const search = () => new URLSearchParams(window.location.search);

describe('the first page', () => {
  it('offers the usual themes and stages to an administrator, and sends nothing until asked', async () => {
    const user = userEvent.setup();
    const overview = {
      isSetUp: false,
      hasSources: false,
      currency: 'GBP',
      ...years,
      grants: 0,
      amountMinor: 0,
      funders: 0,
      hasOwn: false,
      ownGrants: 0,
      ownAmountMinor: 0,
      todo: {
        failing: [],
        stale: 0,
        unplaced: 0,
        unplacedGrants: 0,
        gapsDue: 0,
        myGapsDue: 0,
        openGaps: 0,
      },
      years: [],
      places: [],
      thinnest: [],
      credits: [],
    };
    const sent = stubApi({
      ...session(),
      [`GET ${API}`]: ok(overview),
      [`POST ${API}/set-up`]: ok({ ...overview, isSetUp: true }),
    });
    openConsole(AT);
    const start = await screen.findByRole('button', { name: 'Use the usual ones' });
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
    await user.click(start);
    await waitFor(() => {
      expect(sent.some(({ key }) => key === `POST ${API}/set-up`)).toBe(true);
    });
  });

  it('is closed to a member without the right', async () => {
    stubApi(session('reviewer'));
    openConsole(AT);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });
});

describe('the map', () => {
  it('shows the same money on a tile and in the table, and keeps the choice in the address', async () => {
    const user = userEvent.setup();
    stubApi({ ...session(), ...mapReads });
    openConsole(`${AT}/map`);

    const tile = await screen.findByRole('button', { name: /North East\s*£45k/ });
    const line = screen.getByRole('rowheader', { name: 'North East' }).closest('tr');
    expect(line?.textContent).toContain('£45,000');
    expect(tile.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('Contains made-up data.', { exact: false })).toBeTruthy();

    await user.click(tile);
    expect(search().get('place')).toBe('E12000001');
    await user.click(
      await screen.findByRole('button', { name: /North East\s*£45k/, pressed: true }),
    );
    expect(search().has('place')).toBe(false);
  });

  it('takes one year with the other when it is set past it', async () => {
    const user = userEvent.setup();
    const shown = { ...facts, to: { year: 2023, name: '2023/24' } };
    stubApi({ ...session(), ...mapReads, [`GET ${API}/facts`]: ok(shown) });
    openConsole(`${AT}/map?from=2022&to=2023`);
    await user.selectOptions(await screen.findByLabelText('First year'), '2025');
    expect([search().get('from'), search().get('to')]).toEqual(['2025', '2025']);
    await user.selectOptions(await screen.findByLabelText('Last year'), '2020');
    expect([search().get('from'), search().get('to')]).toEqual(['2020', '2020']);
  });

  it('saves the choices as a view, not the figures', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...mapReads,
      [`POST ${API}/views`]: {
        status: 201,
        body: {
          id: VIEW,
          name: 'North',
          filters: {},
          shared: true,
          isMine: true,
          canRemove: true,
          by: null,
        },
      },
    });
    openConsole(`${AT}/map?place=E12000001&by=funder`);
    await user.click(await screen.findByRole('button', { name: 'Save this view' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Save this view' }));
    await user.type(dialog.getByLabelText('Name'), 'North');
    await user.click(dialog.getByRole('checkbox'));
    await user.click(dialog.getByRole('button', { name: 'Save view' }));
    expect(await screen.findByText('View saved.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${API}/views`)).toEqual({
      name: 'North',
      filters: { place: 'E12000001' },
      shared: true,
    });
  });

  it('asks before it removes a saved view, with the way back first', async () => {
    const user = userEvent.setup();
    const view = {
      id: VIEW,
      name: 'North',
      filters: {},
      shared: true,
      isMine: true,
      canRemove: true,
      by: null,
    };
    const sent = stubApi({
      ...session(),
      ...mapReads,
      [`GET ${API}/views`]: ok({ views: [view] }),
      [`DELETE ${API}/views/${VIEW}`]: { status: 204 },
    });
    openConsole(`${AT}/map`);
    await user.click(await screen.findByRole('button', { name: 'Remove North' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove North?' }));
    expect(dialog.getByText(/everyone who uses the Funding Map here/)).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('DELETE'))).toBe(false);
    await waitFor(() => {
      expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Go back' }));
    });
    await user.click(dialog.getByRole('button', { name: 'Remove view' }));
    const said = await screen.findByText('North removed.');
    expect(said.closest('[role="status"]')).not.toBeNull();
    expect(sent.some(({ key }) => key === `DELETE ${API}/views/${VIEW}`)).toBe(true);
  });
});

describe('gaps', () => {
  const grid = {
    themes: [{ id: THEME, name: 'Digital inclusion' }],
    cells: [
      {
        place: 'E12000001',
        themeId: THEME,
        grants: 1,
        amountMinor: 100,
        ownGrants: 0,
        gapId: null,
      },
      {
        place: 'S92000003',
        themeId: THEME,
        grants: 9,
        amountMinor: 900,
        ownGrants: 0,
        gapId: null,
      },
    ],
    few: 3,
    currency: 'GBP',
    ...years,
    hasOwn: false,
    credits: [],
  };

  it('are noted from the pair that shows one, with its place, theme and years filled in', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session('programme_manager'),
      [`GET ${API}/gap-grid`]: ok(grid),
      [`GET ${API}/themes`]: ok(themes),
      [`GET ${API}/gap-owners`]: ok({ members: [{ id: OWNER, name: 'Ada Example' }] }),
      [`POST ${API}/gaps`]: { status: 201, body: gap },
      [`GET ${API}/gaps/${GAP}`]: ok(gap),
    });
    openConsole(`${AT}/places-and-causes`);
    // Only the pair with few grants asks to be noted.
    const buttons = await screen.findAllByRole('button', { name: /Note it/ });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0] as HTMLElement);
    const dialog = within(await screen.findByRole('dialog', { name: 'Note a gap' }));
    await user.click(dialog.getByRole('button', { name: 'Note gap' }));
    expect((await dialog.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(bodyOf(sent, `POST ${API}/gaps`)).toBeUndefined();

    await user.type(dialog.getByLabelText('What is missing'), 'Little help to get online');
    await user.selectOptions(dialog.getByLabelText(/Who looks after it/), 'Ada Example');
    await user.click(dialog.getByRole('button', { name: 'Note gap' }));
    expect(
      await screen.findByText('Other funders have added 2 grants since it was noted.'),
    ).toBeTruthy();
    expect(window.location.pathname).toBe(`${AT}/gaps/${GAP}`);
    expect(bodyOf(sent, `POST ${API}/gaps`)).toEqual({
      title: 'Little help to get online',
      why: '',
      place: 'E12000001',
      themeId: THEME,
      from: 2022,
      to: 2026,
      ownerId: OWNER,
      reviewOn: null,
    });
  });

  it('move on to a stage that finishes them, and take notes', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session('programme_manager'),
      [`GET ${API}/gaps/${GAP}`]: ok(gap),
      [`GET ${API}/gap-owners`]: ok({ members: [] }),
      [`GET ${API}/stages`]: ok(stages),
      [`PUT ${API}/gaps/${GAP}`]: ok(gap),
      [`POST ${API}/gaps/${GAP}/notes`]: {
        status: 201,
        body: { id: uuid(9), body: 'Rang a neighbour.', by: 'Ada Example', at: STAMP },
      },
    });
    openConsole(`${AT}/gaps/${GAP}`);
    await user.click(await screen.findByRole('button', { name: 'Change or move on' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Change this gap' }));
    await user.selectOptions(
      dialog.getByLabelText('Stage'),
      await dialog.findByRole('option', { name: 'Acted on (finishes it)' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Save gap' }));
    await waitFor(() => {
      expect(bodyOf(sent, `PUT ${API}/gaps/${GAP}`)).toEqual({
        title: gap.title,
        why: '',
        ownerId: null,
        reviewOn: null,
        stageId: ACTED,
      });
    });
    await user.type(await screen.findByLabelText('Add a note'), 'Rang a neighbour.');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => {
      expect(bodyOf(sent, `POST ${API}/gaps/${GAP}/notes`)).toEqual({ body: 'Rang a neighbour.' });
    });
  });

  it('still show whoever left while looking after one, so it can be handed on', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session('programme_manager'),
      [`GET ${API}/gaps/${GAP}`]: ok({ ...gap, owner: { id: uuid(98), name: null } }),
      [`GET ${API}/gap-owners`]: ok({ members: [{ id: OWNER, name: 'Ada Example' }] }),
      [`GET ${API}/stages`]: ok(stages),
      [`PUT ${API}/gaps/${GAP}`]: ok(gap),
    });
    openConsole(`${AT}/gaps/${GAP}`);
    expect(await screen.findByText('Someone who has left')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Change or move on' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Change this gap' }));
    await dialog.findByRole('option', { name: 'Ada Example' });
    const owner = dialog.getByLabelText<HTMLSelectElement>(/^Who looks after it/);
    expect(owner.selectedOptions[0]?.text).toBe('Someone who has left');
    await user.selectOptions(owner, 'Ada Example');
    await user.click(dialog.getByRole('button', { name: 'Save gap' }));
    await waitFor(() => {
      expect(bodyOf(sent, `PUT ${API}/gaps/${GAP}`)).toMatchObject({ ownerId: OWNER });
    });
  });

  it('are listed by what the address asks for', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [`GET ${API}/gaps`]: ok({ gaps: [gapSummary], nextCursor: null }),
    });
    openConsole(`${AT}/gaps?show=due`);
    const show = await screen.findByLabelText<HTMLSelectElement>('Show');
    expect(show.value).toBe('due');
    expect(await screen.findByRole('link', { name: gap.title })).toBeTruthy();
    await user.selectOptions(show, 'Finished');
    expect(search().get('show')).toBe('closed');
  });

  it('take no page that was asked of another list', async () => {
    const user = userEvent.setup();
    const list = (title: string, nextCursor: string | null) =>
      ok({ gaps: [{ ...gapSummary, id: uuid(title.length + 100), title }], nextCursor });
    stubApi({
      ...session(),
      [`GET ${API}/gaps`]: list('An open gap', 'next'),
      [`GET ${API}/gaps?state=open&cursor=next`]: list('A second open gap', null),
      [`GET ${API}/gaps?state=closed`]: list('A closed gap, at last', 'after'),
    });
    const answer = globalThis.fetch;
    let send = () => {};
    const held = new Promise<void>((resolve) => (send = resolve));
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const response = await answer(url, init);
      if (url.includes('cursor=next')) await held;
      return response;
    });
    openConsole(`${AT}/gaps`);
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    await user.selectOptions(screen.getByLabelText('Show'), 'Finished');
    await screen.findByRole('link', { name: 'A closed gap, at last' });
    send();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('A second open gap')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Show more' }).getAttribute('aria-disabled'),
    ).toBeNull();
  });
});

describe('what an administrator sets', () => {
  it('puts a place on the map, for open data and for our own grants', async () => {
    const user = userEvent.setup();
    const nowhere = {
      key: 'nowhereshire',
      name: 'Nowhereshire',
      grants: 2,
      place: null,
      updatedAt: NEVER,
    };
    const ours = {
      key: 'postcode zz1',
      name: 'Postcodes in ZZ1',
      grants: 1,
      place: null,
      updatedAt: NEVER,
    };
    let taken = false;
    const sent = stubApi({
      ...session(),
      [`GET ${API}/sources`]: ok({
        sources: [
          {
            id: uuid(20),
            title: 'Example open grants',
            credit: 'Contains made-up data.',
            licence: 'Example licence',
            licenceUrl: 'https://example.org/licence',
            since: null,
            loadedAt: STAMP,
            lastCheckedAt: STAMP,
            lastFailure: null,
            grants: 13,
            leftOut: [],
            loads: [],
          },
        ],
        licences: [],
      }),
      [`GET ${API}/unplaced`]: ok({
        places: [nowhere],
        nextCursor: null,
        silent: 0,
        own: { places: [ours], silent: 0 },
      }),
      [`PUT ${API}/unplaced`]: () =>
        taken ? stale : ok({ ...ours, place: 'E12000009', updatedAt: STAMP }),
    });
    openConsole(`${AT}/sources`);
    expect(await screen.findByLabelText('Where Nowhereshire belongs')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Where Postcodes in ZZ1 belongs'), 'South West');
    expect(await screen.findByText('Postcodes in ZZ1 is now in South West.')).toBeTruthy();
    expect(bodyOf(sent, `PUT ${API}/unplaced`)).toEqual({ key: ours.key, place: 'E12000009' });

    // A colleague has since said otherwise, so the list is read again.
    taken = true;
    await user.selectOptions(screen.getByLabelText('Where Postcodes in ZZ1 belongs'), 'London');
    expect((await screen.findByRole('alert')).textContent).toContain(staleProblem.detail);
    expect(openedAts()).toEqual([NEVER, STAMP]);
    await waitFor(() => {
      expect(sent.filter(({ key }) => key === `GET ${API}/unplaced`)).toHaveLength(2);
    });
  });

  it('says when a colleague has changed a theme since, and saves it the second time', async () => {
    const user = userEvent.setup();
    const [theme] = themes.themes;
    let told = false;
    const sent = stubApi({
      ...session(),
      [`GET ${API}/themes`]: ok(themes),
      [`PUT ${API}/themes/${THEME}`]: () => {
        if (told) return ok({ ...theme, name: 'Getting online' });
        told = true;
        return stale;
      },
    });
    openConsole(`${AT}/themes`);
    await user.click(await screen.findByRole('button', { name: 'Edit Digital inclusion' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit Digital inclusion' }));
    const name = dialog.getByLabelText<HTMLInputElement>('Name');
    await user.clear(name);
    await user.type(name, 'Getting online');
    await user.click(dialog.getByRole('button', { name: 'Save theme' }));
    expect(await dialog.findByText(staleProblem.detail)).toBeTruthy();
    expect(name.value).toBe('Getting online');
    await user.click(dialog.getByRole('button', { name: 'Save theme' }));
    expect(await screen.findByText('Theme saved.')).toBeTruthy();
    expect(openedAts()).toEqual([STAMP, null]);
    expect(sent.filter(({ key }) => key.startsWith('PUT'))).toHaveLength(2);
  });

  it('adds a theme with one word to a line', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${API}/themes`]: ok(themes),
      [`POST ${API}/themes`]: {
        status: 201,
        body: { ...themes.themes[0], id: uuid(21), name: 'Older people' },
      },
    });
    openConsole(`${AT}/themes`);
    await user.click(await screen.findByRole('button', { name: 'Add a theme' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Add a theme' }));
    await user.type(dialog.getByLabelText('Name'), 'Older people');
    await user.type(
      dialog.getByLabelText('Words that mark it'),
      ' elderly {enter}{enter}lunch club',
    );
    await user.click(dialog.getByRole('button', { name: 'Save theme' }));
    expect(await screen.findByText('Theme added.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${API}/themes`)).toEqual({
      name: 'Older people',
      description: '',
      words: ['elderly', 'lunch club'],
    });
  });

  it('sets sizes in pounds and sends pence, and says which funder it is', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${API}/settings`]: ok(settings),
      [`GET ${API}/stages`]: ok(stages),
      [`GET ${API}/funders`]: ok({
        funders: [
          {
            id: FUNDER,
            name: 'Quillhaven Foundation',
            grants: 6,
            amountMinor: 100,
            lastAwardedOn: '2026-05-12',
            isOwn: false,
          },
        ],
        nextCursor: null,
        currency: 'GBP',
        ...years,
        credits: [],
      }),
      [`PUT ${API}/settings`]: ok(settings),
    });
    openConsole(`${AT}/settings`);
    const sizes = await screen.findByLabelText(/Where one size of grant ends/);
    expect((sizes as HTMLTextAreaElement).value).toBe('1,000\n10,000');
    await user.clear(sizes);
    await user.type(sizes, '£2,500{enter}50,000');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => {
      expect(bodyOf(sent, `PUT ${API}/settings`)).toEqual({
        years: 5,
        fewGrants: 3,
        sizeEdges: [250_000, 5_000_000],
        ownFunderId: null,
      });
    });
    await user.type(await screen.findByLabelText('Search funders by name'), 'quill');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('button', { name: /This is us/ }));
    await waitFor(() => {
      expect(sent.filter(({ key }) => key === `PUT ${API}/settings`).at(-1)?.body).toMatchObject({
        ownFunderId: FUNDER,
      });
    });
  });

  it('does not offer to turn a stage over while gaps are at it', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [`GET ${API}/settings`]: ok(settings),
      [`GET ${API}/stages`]: ok(stages),
    });
    openConsole(`${AT}/settings`);
    const label = 'A gap that reaches this stage is finished';
    for (const [name, offered] of [
      ['Looking into it', false],
      ['Acted on', true],
    ] as const) {
      await user.click(await screen.findByRole('button', { name: `Edit ${name}` }));
      const dialog = within(await screen.findByRole('dialog'));
      expect(dialog.queryByLabelText(label) !== null).toBe(offered);
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    }
  });

  it('says why in the words of the API when a change is refused', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [`GET ${API}/settings`]: ok(settings),
      [`GET ${API}/stages`]: ok(stages),
      [`PUT ${API}/settings`]: problem(400, 'Check the settings.', [
        { field: 'years', message: 'Enter a whole number from 1 to 20.' },
      ]),
    });
    openConsole(`${AT}/settings`);
    await user.click(await screen.findByRole('button', { name: 'Save settings' }));
    expect(
      (await screen.findAllByText('Enter a whole number from 1 to 20.')).length,
    ).toBeGreaterThan(0);
  });
});

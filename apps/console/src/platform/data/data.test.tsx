// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Role } from '@pixel-scientists/domain/platform';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ids, programme, round } from '../../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import { expectTitle, openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { ok } from '../settings/testing.ts';

setUpConsoleTests();

const SESSION = 'GET /auth/session';
const PROGRAMMES = 'GET /console/exports/360giving/programmes';
const PUBLISHER = 'GET /console/exports/360giving/publisher';
const SAVE_PUBLISHER = 'PUT /console/exports/360giving/publisher';
const EXPORT = 'GET /console/exports/360giving';
const SNAPSHOT = '/api/console/warehouse/snapshot';
const FEEDS = 'GET /console/warehouse/feeds';
const ADD_FEED = 'POST /console/warehouse/feeds';
const SOURCES = 'GET /console/warehouse/sources';
const ADD_SOURCE = 'POST /console/warehouse/sources';

const PERSONAL = 'GET /console/warehouse/personal-data';
const CHOOSE = 'PUT /console/warehouse/personal-data';
const noFeeds = ok({ feeds: [], server: { credentials: true, hostingIdentity: false } });

const publisher = {
  funderIdentifier: 'GB-CHC-7654321',
  funderName: 'Northfield Foundation',
  identifierPrefix: '360G-northfield',
  updatedAt: '2026-10-20T09:00:00.000Z',
};

const grant = {
  id: `360G-northfield-${ids.round}`,
  title: 'Autumn 2026',
  description: 'Grants for places where neighbours meet.',
  currency: 'GBP',
  amountAwarded: 25000,
  awardDate: '2026-11-20',
  recipientOrganization: [{ id: 'GB-CHC-1234567', name: 'Riverside Lunch Club' }],
  fundingOrganization: [{ id: 'GB-CHC-7654321', name: 'Northfield Foundation' }],
  grantProgramme: [{ title: 'Community Spaces Fund' }],
  dateModified: '2026-11-20T09:30:00.000Z',
};

const programmes = ok({ programmes: [{ ...programme, rounds: [round] }] });

const released = ok({
  file: { grants: [grant] },
  summary: {
    grants: 1,
    unverifiedRecipients: [{ id: ids.author, name: 'Riverside Lunch Club' }],
  },
});

const sql = '-- warehouse snapshot\nBEGIN;\nCOMMIT;\n';

const readBlob = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(new Error('The file could not be read.'));
    };
    reader.readAsText(blob);
  });

/** What the browser was asked to save, and what each file held. */
const saved: { name: string; text: Promise<string> }[] = [];

beforeEach(() => {
  saved.length = 0;
  const blobs = new Map<string, Blob>();
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${String(blobs.size)}`;
    blobs.set(url, blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob) saved.push({ name: this.download, text: readBlob(blob) });
  });
});

afterEach(() => {
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

/** The snapshot download answers as the API does, a script as an attachment, and everything else goes to the stub. */
function answerSnapshot(reply: Response | (() => Promise<Response>)) {
  const rest = fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) =>
      url === SNAPSHOT
        ? typeof reply === 'function'
          ? reply()
          : Promise.resolve(reply)
        : rest(url, init),
    ),
  );
}

const script = () =>
  new Response(sql, {
    status: 200,
    headers: { 'content-type': 'application/sql', 'content-disposition': 'attachment' },
  });

async function openData(roles: Role[] = ['tenant_admin', 'programme_manager'], more = {}) {
  const sent = stubApi({
    [SESSION]: ok(consoleSession({ roles })),
    [PUBLISHER]: ok({ publisher }),
    [PROGRAMMES]: programmes,
    [FEEDS]: noFeeds,
    [SOURCES]: ok({ sources: [] }),
    [PERSONAL]: ok({ allowed: false, choices: [] }),
    ...more,
  });
  openConsole('/northfield/data');
  await screen.findByRole('heading', { level: 1, name: 'Data' });
  return sent;
}

const button = (name: string) => screen.findByRole('button', { name });

describe('the Data page', () => {
  it('is in the navigation, and has a section for each download', async () => {
    await openData();

    await expectTitle('Data – Fairfold console');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Data' }).getAttribute('href')).toBe(
      '/northfield/data',
    );
    await screen.findByLabelText('Funder identifier');
    expect(screen.getByRole('heading', { level: 2, name: '360Giving file' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Warehouse snapshot' })).toBeTruthy();
    expect(screen.getAllByText(/Anything an applicant wrote/)).toHaveLength(2);
    expect(screen.getAllByText('Awards that have not been released')).toHaveLength(1);
  });

  it('tells someone without either permission what to do next', async () => {
    stubApi({ [SESSION]: ok(consoleSession({ roles: ['programme_manager'] })) });
    openConsole('/northfield/data');

    await screen.findByRole('heading', { level: 2, name: 'You cannot download data' });
    expect(screen.getByText(/Ask an administrator/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download warehouse snapshot' })).toBeNull();
    expect(
      within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', {
        name: 'Data',
      }),
    ).toBeNull();
  });
});

describe('the 360Giving file', () => {
  it('asks for the publisher details first, checks them, and saves them', async () => {
    const sent = await openData(undefined, {
      [PUBLISHER]: ok({ publisher: null }),
      [SAVE_PUBLISHER]: ok(publisher),
    });
    await screen.findByText('Save your publisher details first');
    expect(screen.queryByRole('button', { name: 'Download 360Giving file' })).toBeNull();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText('Funder identifier'), 'northfield');
    await user.type(screen.getByLabelText('Funder name'), 'Northfield Foundation');
    await user.type(screen.getByLabelText('Grant identifier prefix'), 'northfield');
    await user.click(await button('Save publisher details'));

    const summary = await screen.findByRole('alert');
    expect(
      within(summary).getByText(/Enter the funder's identifier from org-id.guide/),
    ).toBeTruthy();
    expect(within(summary).getByText(/Enter the prefix 360Giving gave the funder/)).toBeTruthy();
    expect(sent.some(({ key }) => key === SAVE_PUBLISHER)).toBe(false);

    await user.clear(screen.getByLabelText('Funder identifier'));
    await user.type(screen.getByLabelText('Funder identifier'), 'GB-CHC-7654321');
    await user.clear(screen.getByLabelText('Grant identifier prefix'));
    await user.type(screen.getByLabelText('Grant identifier prefix'), '360G-northfield');
    await user.click(screen.getByRole('button', { name: 'Save publisher details' }));

    await screen.findByText('Publisher details saved.');
    expect(sent.find(({ key }) => key === SAVE_PUBLISHER)?.body).toEqual({
      funderIdentifier: 'GB-CHC-7654321',
      funderName: 'Northfield Foundation',
      identifierPrefix: '360G-northfield',
    });
    expect(await button('Download 360Giving file')).toBeTruthy();
  });

  it('downloads the chosen round, saves the file and says how many grants and which recipients to check', async () => {
    const sent = await openData(undefined, { [`${EXPORT}?roundId=${ids.round}`]: released });
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText('Awards to include'), 'Autumn 2026');
    await user.click(await button('Download 360Giving file'));

    await screen.findByText('Saved 1 grant to 360giving-community-spaces-fund-autumn-2026.json');
    expect(sent.some(({ key }) => key === `${EXPORT}?roundId=${ids.round}`)).toBe(true);
    expect(saved.map(({ name }) => name)).toEqual([
      '360giving-community-spaces-fund-autumn-2026.json',
    ]);
    expect(JSON.parse((await saved[0]?.text) ?? '')).toEqual({ grants: [grant] });
    const warning = screen.getByText(/has an identifier nobody has verified/).closest('div');
    expect(within(warning as HTMLElement).getByText('Riverside Lunch Club')).toBeTruthy();
  });

  it('asks for a whole programme when it is chosen, and saves nothing when no award is released', async () => {
    await openData(undefined, {
      [`${EXPORT}?programmeId=${ids.programme}`]: ok({
        file: { grants: [] },
        summary: { grants: 0, unverifiedRecipients: [] },
      }),
    });
    const user = userEvent.setup();

    await user.click(await button('Download 360Giving file'));

    await screen.findByText('Community Spaces Fund, all rounds has no released awards yet');
    expect(screen.getByText(/Release decisions for a round/)).toBeTruthy();
    expect(saved).toEqual([]);
  });

  it('shows why the file could not be made, in words', async () => {
    await openData(undefined, {
      [`${EXPORT}?programmeId=${ids.programme}`]: problem(
        400,
        'This export has more than 5,000 grants. Choose one round to export fewer.',
      ),
    });
    const user = userEvent.setup();

    await user.click(await button('Download 360Giving file'));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('We could not make the file')).toBeTruthy();
    expect(within(alert).getByText(/Choose one round to export fewer/)).toBeTruthy();
    expect(saved).toEqual([]);
  });

  it('says a download is under way, and ignores a second press', async () => {
    await openData();
    let finish: () => void = () => undefined;
    const rest = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) =>
        url.startsWith('/api/console/exports/360giving?')
          ? new Promise<Response>((resolve) => {
              finish = () => {
                resolve(
                  new Response(JSON.stringify(released.body), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                  }),
                );
              };
            })
          : rest(url, init),
      ),
    );
    const user = userEvent.setup();

    await user.click(await button('Download 360Giving file'));
    await user.click(screen.getByRole('button', { name: 'Download 360Giving file' }));

    expect(screen.getByText('Making the 360Giving file')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Download 360Giving file' }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => typeof url === 'string' && url.includes('/360giving?')),
    ).toHaveLength(1);
    finish();
    await screen.findByText(/Saved 1 grant to/);
    expect(screen.queryByText('Making the 360Giving file')).toBeNull();
  });

  it('leads someone with no programmes to create one', async () => {
    await openData(undefined, { [PROGRAMMES]: ok({ programmes: [] }) });

    await screen.findByText('No programmes yet');
    expect(screen.getByRole('link', { name: 'Go to programmes' }).getAttribute('href')).toBe(
      '/northfield/programmes',
    );
  });

  it('lets an administrator choose a round without the programme manager role', async () => {
    await openData(['tenant_admin']);

    expect(await screen.findByLabelText('Awards to include')).toBeTruthy();
    expect(screen.queryByText('You cannot choose a programme or round')).toBeNull();
  });

  it('can be read again when the details could not be loaded', async () => {
    let reads = 0;
    await openData(undefined, {
      [PUBLISHER]: () => (++reads === 1 ? problem(503, 'The service is busy.') : ok({ publisher })),
    });

    await screen.findByText('The service is busy.');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByLabelText('Funder identifier')).toBeTruthy();
  });
});

describe('the warehouse snapshot', () => {
  it('lists what it holds, from the model, and what it leaves out', async () => {
    await openData();
    const user = userEvent.setup();

    await screen.findByRole('heading', { level: 2, name: 'Warehouse snapshot' });
    expect(screen.getByText(/^Names, contact details and addresses, unless/)).toBeTruthy();
    await user.click(screen.getByText(/Show the \d+ tables/));
    const table = screen.getByRole('table', { name: 'Tables in the warehouse snapshot' });
    expect(within(table).getByText('grants_application')).toBeTruthy();
    expect(within(table).getByText(/Released awards only/)).toBeTruthy();
    const guide = screen.getByRole('link', { name: /How to load the snapshot/ });
    expect(guide.getAttribute('href')).toMatch(/warehouse-snapshot\.md$/);
    expect(guide.getAttribute('rel')).toBe('noreferrer');
  });

  it('saves the script as an .sql file and says so', async () => {
    await openData();
    answerSnapshot(script());
    const user = userEvent.setup();

    await user.click(await button('Download warehouse snapshot'));

    await screen.findByText('Saved northfield-warehouse-snapshot.sql');
    expect(saved.map(({ name }) => name)).toEqual(['northfield-warehouse-snapshot.sql']);
    expect(await saved[0]?.text).toBe(sql);
    const [, init] = vi.mocked(fetch).mock.calls.find(([url]) => url === SNAPSHOT) ?? [];
    expect(init).toMatchObject({ credentials: 'same-origin', redirect: 'error' });
  });

  it('shows the API’s words when the snapshot is refused', async () => {
    await openData();
    answerSnapshot(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Problem',
          status: 413,
          detail: 'This snapshot is larger than 50 MB. Ask your operator for a copy.',
          requestId: 'req_test',
        }),
        { status: 413, headers: { 'content-type': 'application/json' } },
      ),
    );
    const user = userEvent.setup();

    await user.click(await button('Download warehouse snapshot'));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('We could not make the snapshot')).toBeTruthy();
    expect(within(alert).getByText(/Ask your operator for a copy/)).toBeTruthy();
    expect(saved).toEqual([]);
  });

  it('does not save an answer that is not a script', async () => {
    await openData();
    answerSnapshot(new Response('<html></html>', { headers: { 'content-type': 'text/html' } }));
    const user = userEvent.setup();

    await user.click(await button('Download warehouse snapshot'));

    await screen.findByText('Something went wrong on our side. Try again in a few minutes.');
    expect(saved).toEqual([]);
  });

  it('says when it cannot reach the service, and can be tried again', async () => {
    await openData();
    let reached = false;
    answerSnapshot(() => {
      if (reached) return Promise.resolve(script());
      reached = true;
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    const user = userEvent.setup();

    await user.click(await button('Download warehouse snapshot'));
    await screen.findByText(/We could not reach the service/);
    await user.click(screen.getByRole('button', { name: 'Download warehouse snapshot' }));

    await screen.findByText('Saved northfield-warehouse-snapshot.sql');
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('is left out for someone who may take only the 360Giving file', async () => {
    stubApi({
      [SESSION]: ok({
        ...consoleSession({ roles: ['tenant_admin'] }),
        permissions: ['grants.data.export'],
      }),
      [PUBLISHER]: ok({ publisher }),
    });
    openConsole('/northfield/data');

    await screen.findByRole('heading', { level: 2, name: '360Giving file' });
    expect(screen.queryByRole('heading', { name: 'Warehouse snapshot' })).toBeNull();
  });
});

const failedFeed = {
  id: ids.round,
  name: 'Finance warehouse',
  kind: 'bigquery',
  target: { project: 'northfield-data', dataset: 'fairfold' },
  credential: 'key',
  schedule: 'hourly',
  archived: false,
  lastRun: {
    id: ids.author,
    reason: 'schedule',
    status: 'failed',
    requestedAt: '2026-12-15T09:40:00.000Z',
    finishedAt: '2026-12-15T09:41:00.000Z',
    rows: null,
    whole: null,
    read: { all: true, tools: ['grants'] },
    problem: 'not_allowed',
  },
  lastSent: null,
  updatedAt: '2026-12-14T09:00:00.000Z',
};

describe('warehouse feeds', () => {
  it('shows each feed, where it sends, how often and why its last run failed', async () => {
    await openData(undefined, {
      [FEEDS]: ok({ feeds: [failedFeed], server: { credentials: true, hostingIdentity: false } }),
    });

    await screen.findByRole('heading', { level: 3, name: 'Finance warehouse' });
    expect(screen.getByText('BigQuery: northfield-data.fairfold')).toBeTruthy();
    expect(screen.getByText('Every hour')).toBeTruthy();
    expect(screen.getByText('The last run failed')).toBeTruthy();
    expect(screen.getAllByText(/may not write there/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /^Send now/ }).textContent).toBe(
      'Send now to Finance warehouse',
    );
  });

  it('sets a PostgreSQL feed up, checking the form first', async () => {
    const sent = await openData(undefined, {
      [ADD_FEED]: (body: unknown) => ({
        status: 201,
        body: {
          ...failedFeed,
          name: (body as { name: string }).name,
          kind: 'postgres',
          target: (body as { target: unknown }).target,
          credential: 'password',
          lastRun: null,
        },
      }),
    });
    const user = userEvent.setup();

    await user.click(await button('Set up a feed'));
    await user.type(screen.getByLabelText('Name'), 'Self-hosted warehouse');
    await user.click(screen.getByRole('radio', { name: /PostgreSQL/ }));
    await user.type(screen.getByLabelText('Host'), 'warehouse.northfield.example');
    await user.type(screen.getByLabelText('Database'), 'analytics');
    await user.type(screen.getByLabelText('User'), 'fairfold_feed');
    await user.click(screen.getByRole('button', { name: 'Set up feed' }));
    expect(await screen.findAllByText(/at least 1 character/)).not.toHaveLength(0);
    expect(sent.some(({ key }) => key === ADD_FEED)).toBe(false);

    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: 'Set up feed' }));

    await screen.findByText('Self-hosted warehouse saved.');
    expect(sent.find(({ key }) => key === ADD_FEED)?.body).toEqual({
      name: 'Self-hosted warehouse',
      kind: 'postgres',
      target: {
        host: 'warehouse.northfield.example',
        port: 5432,
        database: 'analytics',
        schema: 'fairfold',
        user: 'fairfold_feed',
        tls: true,
      },
      credential: { kind: 'password', password: 'a long password' },
      schedule: 'daily',
    });
  });

  it('offers sending soon after a change, and says which tools a run checked', async () => {
    const run = (read: object | null, rest: object = {}) => ({
      ...failedFeed.lastRun,
      status: 'succeeded',
      problem: null,
      rows: 4,
      whole: false,
      read,
      ...rest,
    });
    await openData(undefined, {
      [FEEDS]: ok({
        feeds: [{ ...failedFeed, schedule: 'changes' }],
        server: { credentials: true, hostingIdentity: false },
      }),
      [`GET /console/warehouse/feeds/${ids.round}/runs`]: ok({
        runs: [
          run({ all: false, tools: ['grants', 'crm'] }, { id: ids.author, reason: 'changes' }),
          run({ all: false, tools: [] }, { id: ids.round, rows: 0 }),
          run(null, { id: ids.programme, whole: true, reason: 'manual' }),
        ],
      }),
    });
    const user = userEvent.setup();
    await screen.findByRole('heading', { level: 3, name: 'Finance warehouse' });
    expect(screen.getByText('Soon after a change')).toBeTruthy();
    await user.click(screen.getByText(/^Run history/));
    expect(await screen.findByText('Something changed')).toBeTruthy();
    expect(screen.getByText('Checked Grants and CRM')).toBeTruthy();
    expect(screen.getByText('No tool had changed')).toBeTruthy();
    expect(screen.getByText('Sent by hand')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /^Change/ }));
    expect(screen.getByLabelText('How often')).toHaveProperty('value', 'changes');
  });

  it('says when the server cannot keep a key or password', async () => {
    await openData(undefined, {
      [FEEDS]: ok({ feeds: [], server: { credentials: false, hostingIdentity: false } }),
    });
    expect(await screen.findByText('Keys and passwords cannot be kept yet')).toBeTruthy();
  });
});

const source = {
  id: ids.programme,
  feedId: ids.round,
  name: 'Risk model',
  record: 'organisation',
  table: 'organisation_risk',
  idColumn: 'organisation_id',
  dateColumn: 'as_of',
  figures: [
    {
      key: 'wh_band',
      label: 'Risk band',
      help: '',
      type: 'select',
      column: 'band',
      options: [
        { key: 'c_high', label: 'High', tone: 'red' },
        { key: 'c_low', label: 'Low', tone: null },
      ],
    },
  ],
  schedule: 'daily',
  archived: false,
  lastRead: {
    id: ids.author,
    reason: 'schedule',
    status: 'succeeded',
    requestedAt: '2026-12-28T06:00:00.000Z',
    finishedAt: '2026-12-28T06:00:04.000Z',
    found: {
      rows: 42,
      records: 38,
      changed: 3,
      leftOut: { unknown: 2, person: 0, repeated: 1, dates: 0, values: { wh_band: 4 } },
    },
    problem: null,
  },
  lastWorked: '2026-12-28T06:00:04.000Z',
  updatedAt: '2026-12-20T09:00:00.000Z',
};
const oneFeed = ok({
  feeds: [failedFeed],
  server: { credentials: true, hostingIdentity: false },
});

describe('figures from the warehouse', () => {
  it('says what each source brings back, how its last read went and what was left out', async () => {
    await openData(undefined, { [FEEDS]: oneFeed, [SOURCES]: ok({ sources: [source] }) });
    await screen.findByRole('heading', { level: 3, name: 'Risk model' });
    expect(screen.getByText('Organisations, from organisation_risk: Risk band')).toBeTruthy();
    expect(screen.getByText(/38 organisations have figures, 3 different from before/)).toBeTruthy();
    expect(
      screen.getByText('2 rows were left out: no organisation here has that id.'),
    ).toBeTruthy();
    expect(
      screen.getByText('4 values of Risk band left empty: not one of its choices.'),
    ).toBeTruthy();
    expect(screen.getByText(/^1 organisation had more than one row/)).toBeTruthy();
  });

  it('is set up through a feed, each figure checked before anything is sent', async () => {
    const sent = await openData(undefined, {
      [FEEDS]: oneFeed,
      [ADD_SOURCE]: { status: 201, body: { ...source, name: 'Need index', lastRead: null } },
    });
    const user = userEvent.setup();
    await user.click(await button('Bring figures back'));
    const form = within(await screen.findByRole('form', { name: 'Bring figures back' }));
    await user.type(form.getByLabelText('Name'), 'Need index');
    await user.click(form.getByRole('radio', { name: /Applications and grants/ }));
    expect(form.getByLabelText('Id column')).toHaveProperty('value', 'application_id');
    await user.click(form.getByRole('radio', { name: /Organisations/ }));
    await user.type(form.getByLabelText('Table or view'), 'need index');
    await user.type(form.getByLabelText('Column'), 'band');
    await user.type(form.getByLabelText('Name on the page'), 'Need');
    await user.selectOptions(form.getByLabelText('Kind of value'), 'select');
    await user.type(form.getByLabelText('Choice 1'), 'High');
    await user.selectOptions(form.getByLabelText('Colour of choice 1'), 'red');
    await user.click(form.getByRole('button', { name: 'Save and read now' }));
    // The table's name has a space in it and the second choice is empty.
    expect(await form.findAllByText(/^Enter the name of the table or view/)).toHaveLength(2);
    expect(form.getByLabelText('Choice 2').getAttribute('aria-invalid')).toBe('true');
    expect(sent.some(({ key }) => key === ADD_SOURCE)).toBe(false);

    await user.clear(form.getByLabelText('Table or view'));
    await user.type(form.getByLabelText('Table or view'), 'need_index');
    await user.type(form.getByLabelText('Choice 2'), 'Low');
    await user.click(form.getByRole('button', { name: 'Save and read now' }));
    await screen.findByText(/^Need index saved\. It will be read/);
    expect(sent.find(({ key }) => key === ADD_SOURCE)?.body).toEqual({
      name: 'Need index',
      feedId: ids.round,
      record: 'organisation',
      table: 'need_index',
      idColumn: 'organisation_id',
      dateColumn: null,
      schedule: 'daily',
      figures: [
        {
          column: 'band',
          label: 'Need',
          help: '',
          type: 'select',
          options: [
            { label: 'High', tone: 'red' },
            { label: 'Low', tone: null },
          ],
        },
      ],
    });
  });

  it('asks for a feed first when there is none', async () => {
    await openData();
    const user = userEvent.setup();
    await user.click(await button('Bring figures back'));
    expect(await screen.findByText('Set up a feed first')).toBeTruthy();
  });

  it('shows what is there when a source is changed, and says what archiving does', async () => {
    await openData(undefined, { [FEEDS]: oneFeed, [SOURCES]: ok({ sources: [source] }) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Change ?Risk model/ }));
    const form = within(screen.getByRole('form', { name: 'Change Risk model' }));
    expect(form.getByLabelText('Date column (optional)')).toHaveProperty('value', 'as_of');
    expect(form.getByLabelText('Colour of choice 1')).toHaveProperty('value', 'red');
    expect(form.queryByRole('button', { name: /^Remove figure/ })).toBeNull();
    await user.click(form.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: /^Archive ?Risk model/ }));
    expect(screen.getByText(/its figures come off every record/)).toBeTruthy();
  });
});

describe('personal data in the warehouse', () => {
  const choice = (allowed: boolean, day: string) => ({
    id: `01890a5d-ac96-774b-bcce-b302099a80${allowed ? '5' : '6'}7`,
    allowed,
    by: allowed ? 'Priya Shah' : null,
    at: `2026-12-${day}T09:00:00.000Z`,
  });

  it('is off, and turned on only once the warning is read and ticked', async () => {
    const sent = await openData(undefined, {
      [CHOOSE]: ok({ allowed: true, choices: [choice(true, '21')] }),
    });
    const user = userEvent.setup();
    expect(await screen.findByText('Nobody has turned this on.')).toBeTruthy();

    await user.click(await button('Turn on personal data'));
    const dialog = screen.getByRole('dialog', { name: 'Send personal data to your warehouse?' });
    const yes = within(dialog).getByRole('button', { name: 'Turn on personal data' });
    await user.click(yes);
    expect(await within(dialog).findByText(/Tick the box/)).toBeTruthy();
    expect(sent.some(({ key }) => key === CHOOSE)).toBe(false);

    await user.click(within(dialog).getByRole('checkbox', { name: /I have read this/ }));
    await user.click(yes);
    expect(await screen.findByText(/Personal data is on/)).toBeTruthy();
    expect(sent.find(({ key }) => key === CHOOSE)?.body).toEqual({
      allowed: true,
      understood: true,
    });
    expect(screen.getByText(/^Turned on by Priya Shah/)).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Who chose, newest first' })).toBeTruthy();
  });

  it('is turned off again, and says who chose each time', async () => {
    const sent = await openData(undefined, {
      [PERSONAL]: ok({ allowed: true, choices: [choice(true, '20')] }),
      [CHOOSE]: ok({ allowed: false, choices: [choice(false, '21'), choice(true, '20')] }),
    });
    const user = userEvent.setup();
    await user.click(await button('Turn off personal data'));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Stop sending personal data?' })).getByRole(
        'button',
        { name: 'Turn off personal data' },
      ),
    );
    expect(await screen.findByText(/Personal data is off/)).toBeTruthy();
    expect(sent.find(({ key }) => key === CHOOSE)?.body).toEqual({ allowed: false });
    expect(screen.getByText(/^Turned off by A member of your team/)).toBeTruthy();
  });
});

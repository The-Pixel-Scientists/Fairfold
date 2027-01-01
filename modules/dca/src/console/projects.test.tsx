// SPDX-License-Identifier: AGPL-3.0-or-later

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { dcaMessages, dcaRefusals, type DcaOverview } from '../contracts/index.ts';
import {
  CONTRACT,
  PROJECT,
  figures,
  formReads,
  id,
  manager,
  ok,
  open,
  project,
  refused,
  session,
  settings,
  stubFetch,
} from './harness.test.tsx';

const none = {
  projectsLate: 0,
  projectsOver: 0,
  projectsUnbudgeted: 0,
  projectsUnreported: 0,
  purchasesQuoting: 0,
  purchasesWaiting: 0,
  purchasesApproved: 0,
  contractsEnding: 0,
  contractsOver: 0,
  contractsLate: 0,
  contractsUnapproved: 0,
};

const overview = (change: Partial<DcaOverview> = {}): DcaOverview => ({
  openProjects: 1,
  totals: [{ currency: 'GBP', projects: 1, ...figures(1_000_000, 400_000, 250_000) }],
  currency: 'GBP',
  months: [{ month: '2026-06', spentMinor: 400_000, promisedMinor: 0 }],
  todo: none,
  coming: [],
  warnDays: 30,
  ...change,
});

const page = (projects = [project()]) => ({
  projects,
  total: projects.length,
  page: 1,
  pageSize: 25,
});

const landing = (change: Partial<DcaOverview> = {}, projects = [project()]) => ({
  'GET /activity-settings': ok(settings),
  'GET /activities-overview': ok(overview(change)),
  'GET /projects?show=open': ok({ ...page(projects), totals: overview(change).totals }),
});

const path = `/activities/projects/${PROJECT}`;

const record = (value = project()) => ({
  ...formReads,
  [`GET /projects/${PROJECT}`]: ok(value),
  [`GET /projects/${PROJECT}/costs`]: ok({
    costs: [],
    currency: 'GBP',
    total: 0,
    page: 1,
    pageSize: 10,
  }),
  [`GET /projects/${PROJECT}/tasks`]: ok({ tasks: [], assignable: [] }),
  [`GET /purchases?show=all&project=${PROJECT}`]: ok({
    purchases: [],
    total: 0,
    page: 1,
    pageSize: 25,
  }),
  [`GET /supplier-contracts?show=all&project=${PROJECT}`]: ok({
    contracts: [],
    total: 0,
    page: 1,
    pageSize: 25,
  }),
  [`GET /grantee-support?project=${PROJECT}`]: ok({
    support: [],
    total: 0,
    page: 1,
    pageSize: 25,
    minutes: 0,
    grantees: 0,
  }),
});

describe('the landing page', () => {
  it('says what needs doing, with a way to each', async () => {
    stubFetch(
      landing({
        todo: { ...none, projectsOver: 2, purchasesWaiting: 1 },
        coming: [
          {
            kind: 'payment',
            id: id(32),
            recordId: CONTRACT,
            title: 'On signing',
            about: 'Printing the guides',
            on: '2026-12-01',
            late: true,
            amountMinor: 150_000,
            currency: 'GBP',
          },
        ],
      }),
    );
    open('/activities', session());
    expect(await screen.findByText('2 projects are over budget')).toBeTruthy();
    expect(screen.getByText('1 purchase is waiting for approval')).toBeTruthy();
    expect(screen.queryByText(/late milestone/)).toBeNull();
    expect(screen.getByRole('link', { name: 'On signing' }).getAttribute('href')).toBe(
      `/activities/contracts/${CONTRACT}`,
    );
    const row = within(screen.getByRole('row', { name: /Harbour hub/ }));
    expect(row.getByText('£3,500')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add a project' })).toBeNull();
  });

  it('starts someone off where there are no projects', async () => {
    stubFetch(landing({ openProjects: 0, totals: [], months: [] }, []));
    open('/activities', manager);
    expect(await screen.findByRole('heading', { name: 'Add your first project' })).toBeTruthy();
    for (const link of screen.getAllByRole('link', { name: 'Add a project' })) {
      expect(link.getAttribute('href')).toBe('/activities/projects/new');
    }
  });

  it('is refused to someone who may not read the records', async () => {
    stubFetch({});
    open('/activities', { ...session(), permissions: [] });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('a project', () => {
  it('reads with nothing to change for someone who may only look', async () => {
    stubFetch(record());
    open(path, session());
    expect(await screen.findByRole('heading', { level: 1, name: 'Harbour hub' })).toBeTruthy();
    expect(screen.getByText('1 milestone late')).toBeTruthy();
    expect(await screen.findByText('Nothing is being bought for this project.')).toBeTruthy();
    for (const name of [/^Record a cost$/, /^Change the budget$/, /^Reached/, /^Close project$/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('is over budget in words, not by colour alone', async () => {
    stubFetch(record(project({ figures: figures(1_000_000, 900_000, 250_000) })));
    open(path, session());
    expect((await screen.findAllByText('Over budget')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('£1,500').length).toBeGreaterThan(0);
  });

  it('starts a first budget with a line, and asks what it is for', async () => {
    const saved = project({ budget: project().budget });
    const key = `PUT /projects/${PROJECT}/budget`;
    const sent = stubFetch({
      ...record(project({ budget: [], categories: [], figures: figures(null) })),
      [key]: ok(saved),
    });
    open(path, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Set the budget' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.type(dialog.getByLabelText('Amount'), '10,000');
    await userEvent.click(dialog.getByRole('button', { name: 'Save budget' }));
    expect((await dialog.findAllByText(dcaMessages.category)).length).toBeGreaterThan(0);
    await userEvent.selectOptions(dialog.getByLabelText('Cost category'), 'Staff time');
    await userEvent.click(dialog.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByRole('button', { name: 'Change the budget' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sent.to(key)).toEqual([
      { lines: [{ categoryKey: 'staff', description: '', amountMinor: 1_000_000 }] },
    ]);
  });

  /** When each copy that was saved had been read. */
  const openedAts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === 'PUT')
      .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
  const changed = {
    status: staleProblem.status,
    body: { ...staleProblem, requestId: 'req_test' },
  };

  it('says when the budget was changed by someone else, and saves it on a second press', async () => {
    let tries = 0;
    stubFetch({
      ...record(),
      [`PUT /projects/${PROJECT}/budget`]: () => {
        tries += 1;
        return tries === 1 ? changed : ok(project());
      },
    });
    open(path, manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Change the budget' }));
    const what = screen.getByLabelText(/^What for/);
    await userEvent.clear(what);
    await userEvent.type(what, 'Three people');
    await userEvent.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect((what as HTMLInputElement).value).toBe('Three people');
    await userEvent.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText('Budget saved.')).toBeTruthy();
    expect(openedAts()).toEqual([project().budgetSetAt, null]);
  });

  it('reads the plan again when a milestone to be reached has been changed', async () => {
    const [first, second] = project().milestones;
    const moved = { ...second, name: 'First course over', updatedAt: '2026-06-02T09:00:00.000Z' };
    let value = project();
    let tries = 0;
    stubFetch({
      ...record(),
      [`GET /projects/${PROJECT}`]: () => ok(value),
      [`PUT /projects/${PROJECT}/milestones/${id(3)}`]: () => {
        tries += 1;
        if (tries > 1) return ok(value);
        value = project({ milestones: [first, moved] as typeof value.milestones });
        return changed;
      },
    });
    open(path, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Reached\s*First course/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Record as reached' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(await screen.findByText(/^First course over is recorded as reached/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Record as reached' }));
    expect(await screen.findByText('First course over recorded as reached.')).toBeTruthy();
    expect(openedAts()).toEqual([second?.updatedAt, moved.updatedAt]);
  });

  it('records a milestone as reached today, once that is confirmed', async () => {
    const key = `PUT /projects/${PROJECT}/milestones/${id(3)}`;
    const sent = stubFetch({
      ...record(),
      [key]: ok(project({ milestonesLate: 0, next: null })),
    });
    open(path, manager);
    await userEvent.click(await screen.findByRole('button', { name: /^Reached.*First course/ }));
    expect(sent.to(key)).toEqual([]);
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Record as reached' }),
    );
    expect(await screen.findByText('First course ends recorded as reached.')).toBeTruthy();
    expect(screen.queryByText('1 milestone late')).toBeNull();
    expect(sent.to(key)).toMatchObject([{ name: 'First course ends', dueOn: '2026-11-30' }]);
  });
});

describe('adding a project', () => {
  it('offers the next reference, and opens what was added', async () => {
    const added = 'POST /projects';
    const sent = stubFetch({ ...record(), [added]: ok(project(), 201) });
    open('/activities/projects/new', manager);
    const reference = await screen.findByLabelText('Reference');
    expect((reference as HTMLInputElement).value).toBe('P-008');
    await userEvent.type(screen.getByLabelText('Name'), 'Harbour hub');
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Harbour hub' })).toBeTruthy();
    expect(window.location.pathname).toBe(path);
    expect(sent.to(added)).toMatchObject([
      { reference: 'P-008', name: 'Harbour hub', currency: 'GBP', leadId: null, frameworkIds: [] },
    ]);
  });

  it('puts what the server refuses beside the field', async () => {
    stubFetch({
      ...formReads,
      'POST /projects': refused('Check what you entered.', [
        { field: 'reference', message: dcaRefusals.referenceTaken },
      ]),
    });
    open('/activities/projects/new', manager);
    await userEvent.type(await screen.findByLabelText('Name'), 'Harbour hub');
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(await screen.findAllByText(dcaRefusals.referenceTaken)).toHaveLength(2);
  });
});

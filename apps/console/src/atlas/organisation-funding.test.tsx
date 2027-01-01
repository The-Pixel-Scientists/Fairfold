// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who else funds an organisation (issue 877): on its page in CRM, and on the
// page of its own. How they look is checked by e2e/atlas-accessibility.

import { staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok, SESSION } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import {
  ANSWER,
  FUNDER,
  funding,
  inCrm,
  nothing,
  ORGANISATION,
  SAME_NAME,
} from './funding-fixtures.ts';

setUpConsoleTests();

const API = `/console/funding-map/organisations/${ORGANISATION}`;
const ownPage = `/northfield/funding-map/organisations/${ORGANISATION}`;
const crmPage = `/northfield/crm/organisations/${ORGANISATION}`;
const TITLE = 'Who else funds them';

const session = () => ({
  [SESSION]: ok(consoleSession({ modules: ['crm', 'atlas'], roles: ['programme_manager'] })),
});

describe("an organisation's page in CRM", () => {
  it('sums up what others have given, who gave it, how old it is and whose licence it is', async () => {
    stubApi({ ...session(), ...inCrm, [`GET ${API}`]: ok(funding) });
    openConsole(crmPage);
    const region = await screen.findByRole('region', { name: TITLE });
    const panel = within(region);
    expect(
      panel.getByText('Quillhaven Foundation has given most: £26,000, 84% of the money.'),
    ).toBeTruthy();
    expect(panel.getByRole('group').textContent).toContain('Money from others£31k');
    expect(panel.getByRole('link', { name: 'Quillhaven Foundation' }).getAttribute('href')).toBe(
      `/northfield/funding-map/funders/${FUNDER}`,
    );
    expect(panel.getByRole('link', { name: 'See every grant' }).getAttribute('href')).toBe(ownPage);
    for (const words of [
      'Only funders who publish their grants are here',
      '1 grant in another currency is counted, but not in the money.',
      'Your own 2 published grants to them, worth £15,000, are left out.',
      'Also published as Riverside Community Trust.',
      'Contains made-up data.',
      'Loaded on 3 November 2026',
      'Some funders publish their own grants under Open Government Licence v3.0 (opens in a new tab).',
    ]) {
      expect(region.textContent).toContain(words);
    }
  });

  it('says that no grants found does not mean none, and how to find more', async () => {
    stubApi({ ...session(), ...inCrm, [`GET ${API}`]: ok(nothing) });
    openConsole(crmPage);
    const region = await screen.findByRole('region', { name: TITLE });
    expect(region.textContent).toContain(
      'They may still have some, as not every funder publishes.',
    );
    expect(region.textContent).toContain('Their record has no charity or company number');
    expect(within(region).queryByRole('link', { name: 'See every grant' })).toBeNull();
  });

  it('shows nothing while no open data is loaded, and asks nothing while the tool is off', async () => {
    const off = { ...nothing, hasData: false, credits: [] };
    const first = stubApi({ ...session(), ...inCrm, [`GET ${API}`]: ok(off) });
    openConsole(crmPage);
    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    await waitFor(() => {
      expect(first.some(({ key }) => key === `GET ${API}`)).toBe(true);
      expect(screen.queryByText('Loading who else funds them')).toBeNull();
    });
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull();
    cleanup();

    const sent = stubApi({
      [SESSION]: ok(consoleSession({ modules: ['crm'], roles: ['programme_manager'] })),
      ...inCrm,
    });
    openConsole(crmPage);
    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(sent.some(({ key }) => key.includes('funding-map'))).toBe(false);
  });
});

describe('the same name', () => {
  it('is counted once somebody says so, with the new figures and somewhere to go on from', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...inCrm,
      [`GET ${API}`]: ok(funding),
      [`PUT ${API}/matches`]: ok({
        ...funding,
        grants: 6,
        amountMinor: 4_000_000,
        suggestions: [],
      }),
    });
    openConsole(crmPage);
    const region = await screen.findByRole('region', { name: TITLE });
    expect(region.textContent).toContain(
      '2 grants worth £9,000 from Merrowdale Trust, 2024 to 2025 (South West).',
    );
    expect(region.textContent).toContain('Published with another number, 1000002.');
    await user.click(
      within(region).getByRole('button', {
        name: 'Yes, the same as Riverside Trust Ltd, GB-CHC-1000002',
      }),
    );
    expect(await screen.findByText('Their 2 grants are now counted.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({
      grantId: SAME_NAME,
      same: true,
    });
    expect(region.textContent).toContain('Money from others£40kGrants6');
    expect(document.activeElement?.textContent).toBe('Published under the same name');
  });

  it('shows what a colleague has answered since, and changes nothing', async () => {
    const user = userEvent.setup();
    let answered = false;
    stubApi({
      ...session(),
      ...inCrm,
      [`GET ${API}`]: () => ok(answered ? { ...funding, suggestions: [] } : funding),
      [`PUT ${API}/matches`]: () => {
        answered = true;
        return { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } };
      },
    });
    openConsole(crmPage);
    const about = 'Riverside Trust Ltd, GB-CHC-1000002';
    await user.click(await screen.findByRole('button', { name: `No, somebody else for ${about}` }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: `Yes, the same as ${about}` })).toBeNull();
    });
  });

  it('can be taken back', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...inCrm,
      [`GET ${API}`]: ok(funding),
      [`DELETE ${API}/matches/${ANSWER}`]: { status: 204, body: undefined },
    });
    openConsole(crmPage);
    expect(
      await screen.findByText(
        'Riverside Trust, published with no number, is the same organisation. Said by Mary Somerville on 3 November 2026.',
      ),
    ).toBeTruthy();
    const undo = await screen.findByRole('button', {
      name: 'Undo the answer about Riverside Trust, no number',
    });
    await user.click(undo);
    expect(await screen.findByText('Undone.')).toBeTruthy();
    expect(sent.filter(({ key }) => key === `GET ${API}`)).toHaveLength(2);
  });

  it('says why in the words of the API when it cannot be kept', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      ...inCrm,
      [`GET ${API}`]: ok(funding),
      [`PUT ${API}/matches`]: problem(404, 'We could not find what you asked for.'),
    });
    openConsole(crmPage);
    await user.click(await screen.findByRole('button', { name: /^No, somebody else/ }));
    expect(await screen.findByText('We could not find what you asked for.')).toBeTruthy();
  });
});

describe('the page of its own', () => {
  it('lists every grant, and gives them in a file', async () => {
    stubApi({
      ...session(),
      [`GET ${API}`]: ok(funding),
      [`GET ${API}/grants`]: ok({ grants: funding.recent, nextCursor: null }),
    });
    openConsole(ownPage);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Who else funds Riverside Trust' }),
    ).toBeTruthy();
    const table = await screen.findByRole('table', { name: /newest first/ });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText(/Nothing is published for 1 year in between/)).toBeTruthy();
    expect(
      screen.getByText(/Quillhaven Foundation has given most: £26,000, 84% of the money\./),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download as CSV' })).toBeTruthy();
  });
});

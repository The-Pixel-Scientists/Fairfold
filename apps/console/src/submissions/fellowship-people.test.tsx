// SPDX-License-Identifier: AGPL-3.0-or-later

import { fellowshipMessages } from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SESSION } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const SUBMISSION = uuid(1);
const FELLOW = uuid(4);
const FELLOWSHIP = `/console/submissions/${SUBMISSION}/fellowship`;
const ADD = `POST ${FELLOWSHIP}/people`;
const host = { id: uuid(5), name: 'Eastmere Observatory', current: true };

const view = {
  submission: {
    id: SUBMISSION,
    fellow: { id: FELLOW, name: 'Mary Somerville', current: true },
    programme: { id: uuid(2), title: 'Shoreline Fellowships' },
    round: { id: uuid(3), title: '2026' },
  },
  applies: true,
  suggestedHost: host,
  stipend: {
    currency: 'GBP',
    awardMinor: 2400000,
    scheduledMinor: 0,
    paidMinor: 0,
    afterEndMinor: 0,
    changes: 'directly',
  },
  fellowship: {
    id: uuid(7),
    title: 'Charting the tidal pools',
    host,
    startsOn: '2026-01-05',
    firstEndsOn: '2027-01-04',
    endsOn: '2027-01-04',
    timePercent: 60,
    cohort: '2026',
    standing: 'active',
    people: [],
    reviews: [],
    changes: [],
  },
};

const found = {
  audience: 'staff',
  groups: [
    {
      module: 'party',
      results: [{ id: FELLOW, kind: 'party.person', label: 'Mary Somerville' }],
      more: false,
    },
  ],
};

/** Opens the fellowship and its form for adding a person. */
async function openForm(replies = {}) {
  const sent = stubApi({
    [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
    [`GET ${FELLOWSHIP}`]: ok(view),
    ...replies,
  });
  openConsole(`/northfield/fellowships/${SUBMISSION}`);
  await userEvent.click(await screen.findByRole('button', { name: 'Add a person' }));
  return sent;
}

const box = () => screen.getByRole('combobox', { name: 'Person' });
const add = () => userEvent.click(screen.getByRole('button', { name: 'Add the person' }));

describe('adding a person to a fellowship', () => {
  it('asks for the person beside the box, and sends nothing, when nobody is chosen', async () => {
    const sent = await openForm();
    await add();

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Choose the person.' })).toBeTruthy();
    expect(box().getAttribute('aria-invalid')).toBe('true');
    const said = box().getAttribute('aria-describedby')?.split(' ').at(-1) ?? '';
    expect(document.getElementById(said)?.textContent).toBe('Choose the person.');
    expect(sent.filter(({ key }) => key === ADD)).toEqual([]);
  });

  it('says beside the person why the API refused them', async () => {
    const sent = await openForm({
      'POST /console/party-search': ok(found),
      [ADD]: problem(400, 'Check the fields and try again.', [
        { field: 'body.personId', message: fellowshipMessages.personIsFellow },
      ]),
    });
    await userEvent.type(box(), 'Somerville');
    await userEvent.click(await screen.findByRole('option', { name: 'Mary Somerville' }));
    await add();

    const summary = await screen.findByRole('alert');
    expect(
      within(summary).getByRole('link', { name: fellowshipMessages.personIsFellow }),
    ).toBeTruthy();
    // Once in the summary, and once beside the person.
    expect(screen.getAllByText(fellowshipMessages.personIsFellow)).toHaveLength(2);
    expect(sent.at(-1)?.key).toBe(ADD);
  });
});

describe('a fellowship whose award is closed', () => {
  it('says it takes no more changes and offers none', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [`GET ${FELLOWSHIP}`]: ok({
        ...view,
        stipend: { ...view.stipend, changes: 'never' },
        fellowship: {
          ...view.fellowship,
          standing: 'finished',
          people: [
            {
              id: uuid(8),
              person: { id: uuid(9), name: 'Caroline Herschel', current: true },
              role: 'supervisor',
              startsOn: '2026-01-05',
              endsOn: null,
            },
          ],
        },
      }),
    });
    openConsole(`/northfield/fellowships/${SUBMISSION}`);

    expect(await screen.findByText(fellowshipMessages.closed)).toBeTruthy();
    for (const name of [
      'Add a person',
      'Plan reviews',
      'Extend',
      'Pause',
      'End early',
      'Change the details',
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });
});

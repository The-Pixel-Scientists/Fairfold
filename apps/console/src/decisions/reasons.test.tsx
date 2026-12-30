// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own reasons for giving no award, and how often each is
// given (ADR 0115).

import { shippedDecisionReasons } from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { joined } from '../testing/names.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, ids, manager, ok, programme, round } from './fixtures.ts';

setUpConsoleTests();

const PATH = '/northfield/decision-reasons';
const [first, second] = shippedDecisionReasons;
if (first === undefined || second === undefined) throw new Error('No reasons ship.');

const saved = {
  reasons: [
    { ...first, given: 2 },
    { ...second, given: 0 },
  ],
  updatedAt: null,
};
const figures = {
  decided: 3,
  withoutReason: 1,
  withFeedback: 1,
  reasons: [{ key: first.key, label: first.label, declined: 2, waitlisted: 0 }],
};
const reads = {
  ...manager(),
  [api.reasons]: ok(saved),
  [api.figures]: ok(figures),
  [api.programmes]: ok({ programmes: [] }),
};

describe('reasons for decisions', () => {
  it('counts what has been given', async () => {
    stubApi(reads);
    openConsole(PATH);
    await heading('Reasons for decisions');

    const line = await screen.findByRole('row', { name: new RegExp(`^${first.label}`) });
    expect(line.textContent).toBe(`${first.label}20`);
    expect(screen.getByRole('region', { name: 'How often each is given' }).textContent).toContain(
      'With no reason1',
    );
  });

  it('counts one round, chosen here or by the address it was opened at', async () => {
    const user = userEvent.setup();
    const query = (search: string) => `${api.figures}${search}`;
    const sent = stubApi({
      ...reads,
      [api.programmes]: ok({ programmes: [{ ...programme, rounds: [round] }] }),
      [query(`?roundId=${ids.round}`)]: ok(figures),
      [query(`?programmeId=${ids.programme}`)]: ok(figures),
    });
    openConsole(`${PATH}?roundId=${ids.round}`);
    const picker = await screen.findByLabelText<HTMLSelectElement>('Round');
    expect(picker.selectedOptions[0]?.textContent).toBe('Autumn 2026');
    // The only programme needs no picker of its own.
    expect(screen.queryByLabelText('Programme')).toBeNull();
    await user.selectOptions(picker, 'Every round');
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLSelectElement>('Round').value).toBe('');
    });
    const asked = sent.filter(({ key }) => key.startsWith(api.figures)).map(({ key }) => key);
    expect(asked).toEqual([query(`?roundId=${ids.round}`), query(`?programmeId=${ids.programme}`)]);
  });

  it('adds one, renames one, and offers no way to take out one that is given', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...reads,
      [api.saveReasons]: (body) => {
        const { reasons } = body as { reasons: object[] };
        return ok({
          reasons: reasons.map((one) => ({ ...one, given: 0 })),
          updatedAt: '2026-12-29T17:00:00.000Z',
        });
      },
    });
    openConsole(PATH);

    const list = await screen.findByRole('region', { name: 'Your list' });
    expect(
      within(list).queryByRole('button', { name: joined('Take out', first.label) }),
    ).toBeNull();
    expect(
      within(list).getByRole('button', { name: joined('Take out', second.label) }),
    ).toBeTruthy();

    await user.click(within(list).getByRole('button', { name: joined('Change', first.label) }));
    const name = within(list).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Outside our rules');
    await user.click(within(list).getByRole('button', { name: 'Add a reason' }));
    await user.click(within(list).getByRole('button', { name: 'Save the reasons' }));
    expect(within(list).getAllByText('Give the reason a name.').length).toBeGreaterThan(0);
    await user.type(within(list).getAllByLabelText('Name')[1] as HTMLElement, 'Sent late');
    await user.click(within(list).getByRole('button', { name: 'Save the reasons' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.saveReasons)?.body).toMatchObject({
        reasons: [
          { key: first.key, label: 'Outside our rules' },
          { key: second.key, label: second.label },
          { label: 'Sent late', about: '', used: true },
        ],
      });
    });
  });
});

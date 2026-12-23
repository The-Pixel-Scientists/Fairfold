// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();
// jsdom has no layout, so it does not scroll.
Element.prototype.scrollIntoView = () => undefined;

const WORDING = 'GET /console/settings/wording';
const SAVE = 'PUT /console/settings/wording';
const saved = {
  words: [{ key: 'role.programme_manager', text: 'Grants officer' }],
  defaultStages: ['Sift', 'Panel'],
};

const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const stagesBox = () =>
  screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Stages every new round starts with' });

async function openWording(handlers: Record<string, Parameters<typeof stubApi>[0][string]> = {}) {
  const sent = stubApi({ [SESSION]: ok(administrator()), [WORDING]: ok(saved), ...handlers });
  openConsole('/northfield/settings/wording');
  await heading('Wording');
  await screen.findByRole('textbox', { name: 'Programme manager' });
  return sent;
}

describe('the wording settings page', { timeout: 20_000 }, () => {
  it('shows the funder’s own words in their boxes and the shipped word where it has none', async () => {
    await openWording();

    expect(box('Programme manager').value).toBe('Grants officer');
    expect(box('Reviewer').value).toBe('');
    expect(box('Reviewer').placeholder).toBe('Reviewer');
    expect(box('Awarded').value).toBe('');
    expect(stagesBox().value).toBe('Sift\nPanel');
    expect(
      within(screen.getByRole('navigation', { name: 'Settings' }))
        .getByRole('link', { name: 'Wording' })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('sends every word that is set and the stages in order, and says it has saved', async () => {
    const user = userEvent.setup();
    const answer = {
      words: [{ key: 'status.awarded', text: 'Funded' }],
      defaultStages: ['Sift', 'Panel', 'Board'],
    };
    const sent = await openWording({ [SAVE]: () => ok(answer) });

    await user.clear(box('Programme manager'));
    await user.type(box('Awarded'), ' Funded ');
    await user.type(stagesBox(), '\n\n Board ');
    await user.click(screen.getByRole('button', { name: 'Save wording' }));

    expect(await screen.findByText('Wording saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === SAVE)?.body).toEqual(answer);
    await waitFor(() => {
      expect(box('Awarded').value).toBe('Funded');
    });
    expect(stagesBox().value).toBe('Sift\nPanel\nBoard');
  });

  it('lists the groups under their tools, and a link moves focus to a group', async () => {
    const user = userEvent.setup();
    await openWording();

    const groups = screen.getByRole('navigation', { name: 'Groups of words' });
    expect(within(groups).getByText('Due Diligence')).toBeTruthy();
    await user.click(within(groups).getByRole('link', { name: 'Risk ratings' }));

    const jumped = screen.getByRole('heading', { level: 3, name: 'Risk ratings' });
    expect(document.activeElement).toBe(jumped);
    expect(
      within(screen.getByRole('region', { name: 'Due Diligence' })).getByRole('heading', {
        name: 'Risk ratings',
      }),
    ).toBe(jumped);
  });

  it('finds words by the shipped word, the funder’s own, a hint or a heading', async () => {
    const user = userEvent.setup();
    await openWording();
    const find = screen.getByRole('searchbox', { name: 'Find a word' });
    const shown = () => screen.getAllByRole<HTMLInputElement>('textbox').map(({ name }) => name);

    await user.type(find, 'GRANTS OFF');
    expect(shown()).toEqual(['role-programme_manager']);
    expect(screen.getByText('1 box matches.')).toBeTruthy();

    await user.clear(find);
    await user.type(find, 'highest rating');
    expect(shown()).toEqual(['risk-high']);

    await user.clear(find);
    await user.type(find, 'risk ratings');
    expect(shown()).toEqual(['risk-low', 'risk-medium', 'risk-high']);
    expect(
      within(screen.getByRole('navigation', { name: 'Groups of words' })).getAllByRole('link'),
    ).toHaveLength(1);

    await user.clear(find);
    await user.type(find, 'zzz');
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    expect(screen.getByText(/^Nothing matches/)).toBeTruthy();
  });

  it('sends the words the filter hides, and shows a hidden box that has a problem', async () => {
    const user = userEvent.setup();
    const sent = await openWording({
      [SAVE]: problem(400, 'Check the words.', [
        { field: 'body.words.0.text', message: 'Enter a word with a letter in it.' },
      ]),
    });

    await user.type(screen.getByRole('searchbox', { name: 'Find a word' }), 'awarded');
    expect(screen.queryByRole('textbox', { name: 'Programme manager' })).toBeNull();
    await user.type(box('Awarded'), 'Funded');
    await user.click(screen.getByRole('button', { name: 'Save wording' }));

    const link = await screen.findByRole('link', { name: 'Enter a word with a letter in it.' });
    expect(sent.find(({ key }) => key === SAVE)?.body).toEqual({
      words: [
        { key: 'role.programme_manager', text: 'Grants officer' },
        { key: 'status.awarded', text: 'Funded' },
      ],
      defaultStages: ['Sift', 'Panel'],
    });
    await user.click(link);
    expect(document.activeElement).toBe(box('Programme manager'));
  });
});

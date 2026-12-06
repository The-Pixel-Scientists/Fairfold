// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();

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
});

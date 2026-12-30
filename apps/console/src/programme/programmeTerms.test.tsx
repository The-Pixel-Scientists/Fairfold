// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, ids, manager, ok, programme, reads } from './fixtures.ts';

setUpConsoleTests();

const written = {
  terms: 'Spend the grant on what you applied for.',
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const PAGE = `/northfield/programmes/${programme.id}`;

describe('a programme’s standard agreement terms', () => {
  it('offers to write them, and shows them once written', async () => {
    stubApi({ ...manager(), ...reads });
    const first = openConsole(PAGE);
    await heading('Community Spaces Fund');
    expect(
      (await screen.findByRole('link', { name: 'Write standard terms' })).getAttribute('href'),
    ).toBe(`/northfield/programmes/${ids.programme}/terms`);
    first.unmount();

    stubApi({ ...manager(), ...reads, [api.programmeTerms]: ok(written) });
    openConsole(PAGE);
    expect(await screen.findByText(written.terms)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit the terms' })).toBeTruthy();
  });

  it('saves what is written and goes back to the programme', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      ...reads,
      [api.programmeTerms]: ok(written),
      [api.saveTerms]: ok(written),
    });
    openConsole(`${PAGE}/terms`);
    const box = await screen.findByRole('textbox', { name: 'Terms' });
    await user.clear(box);
    await user.type(box, 'Tell us before you change the project.');
    await user.click(screen.getByRole('button', { name: 'Save the standard terms' }));

    await heading('Community Spaces Fund');
    expect(sent.find(({ key }) => key === api.saveTerms)?.body).toEqual({
      terms: 'Tell us before you change the project.',
    });
  });
});

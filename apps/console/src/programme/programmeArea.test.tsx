// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, ids, manager, ok, programme, reads } from './fixtures.ts';

setUpConsoleTests();

const north = {
  words: 'The North East',
  postcodes: ['NE', 'DH1'],
  updatedAt: '2026-12-01T10:00:00.000Z',
};
const PAGE = `/northfield/programmes/${programme.id}`;

describe('where a programme funds', () => {
  it('offers to say where, and shows it once said', async () => {
    stubApi({ ...manager(), ...reads });
    const first = openConsole(PAGE);
    await heading('Community Spaces Fund');
    expect(
      (await screen.findByRole('link', { name: 'Say where it funds' })).getAttribute('href'),
    ).toBe(`/northfield/programmes/${ids.programme}/area`);
    first.unmount();

    stubApi({ ...manager(), ...reads, [api.programmeArea]: ok(north) });
    openConsole(PAGE);
    expect(await screen.findByText('The North East')).toBeTruthy();
    expect(screen.getByText('NE, DH1')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit where it funds' })).toBeTruthy();
  });

  it('saves the words and the postcodes typed, and goes back to the programme', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...manager(), ...reads, [api.saveArea]: ok(north) });
    openConsole(`${PAGE}/area`);
    await user.type(
      await screen.findByRole('textbox', { name: /^In words, for applicants/ }),
      'The North East',
    );
    await user.type(
      screen.getByRole('textbox', { name: /^Postcodes it covers/ }),
      'ne, sr dh1, ne',
    );
    await user.click(screen.getByRole('button', { name: 'Save where it funds' }));

    await heading('Community Spaces Fund');
    expect(sent.find(({ key }) => key === api.saveArea)?.body).toEqual({
      words: 'The North East',
      postcodes: ['NE', 'SR', 'DH1'],
    });
  });

  it('says what is wrong with a place that is not a postcode, and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...manager(), ...reads, [api.programmeArea]: ok(north) });
    openConsole(`${PAGE}/area`);
    const box = await screen.findByRole('textbox', { name: /^Postcodes it covers/ });
    await user.clear(box);
    await user.type(box, 'Leeds');
    await user.click(screen.getByRole('button', { name: 'Save where it funds' }));
    await waitFor(() => {
      expect(
        screen.getAllByText(
          'Use the start of a UK postcode, like NE or DH1, with a comma between each.',
        ).length,
      ).toBeGreaterThan(0);
    });
    expect(sent.map(({ key }) => key)).not.toContain(api.saveArea);
  });
});

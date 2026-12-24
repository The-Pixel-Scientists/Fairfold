// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ImportMatching } from '@pixel-scientists/domain/platform';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ImportSourceField, SaveMatchingField, ValueMeanings } from './ImportFields.tsx';
import { fittingMatching, noSource, sourceIdOf } from './setup.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const matching = (n: number, ...headings: string[]): ImportMatching => ({
  id: id(n),
  name: `Matching ${String(n)}`,
  source: null,
  kind: 'organisations',
  columns: headings.map((heading) => ({ field: 'name', heading })),
  choices: [],
  dates: 'day_first',
  savedAt: '2026-11-19T10:00:00.000Z',
  savedBy: null,
});

describe('fittingMatching', () => {
  it('takes the matching that names the most of the headings, whatever their case', () => {
    const [small, large] = [matching(1, 'Name'), matching(2, 'Name', 'Town')];
    expect(fittingMatching([small, large], ['town', 'NAME', 'Notes'])).toBe(large);
  });

  it('takes none that names a heading the file does not have', () => {
    expect(fittingMatching([matching(1, 'Name', 'Town')], ['Name'])).toBeNull();
  });
});

describe('sourceIdOf', () => {
  it('asks for nothing when no new system is named', async () => {
    expect(await sourceIdOf(noSource, vi.fn())).toBeNull();
    expect(await sourceIdOf({ id: id(1), adding: null }, vi.fn())).toBe(id(1));
  });

  it('names a new system once, and hands back its id for the next try', async () => {
    const added = { id: id(5), name: 'Old database', used: false };
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(added), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    const kept = vi.fn();
    expect(await sourceIdOf({ id: null, adding: 'Old database' }, kept)).toBe(added.id);
    expect(kept).toHaveBeenCalledWith({ id: added.id, adding: null });
  });
});

function Source() {
  const [value, setValue] = useState(noSource);
  return (
    <ImportSourceField
      sources={[{ id: id(1), name: 'Old database', used: false }]}
      value={value}
      onChange={setValue}
    />
  );
}

describe('the import fields', () => {
  it('asks for a name only when another system is being named', async () => {
    const user = userEvent.setup();
    render(<Source />);
    const system = screen.getByRole('combobox', { name: 'Which system did the file come from?' });
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.selectOptions(system, 'Name another system');
    await user.type(screen.getByRole('textbox', { name: 'Name of the system' }), 'Accounts');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Accounts');
    await user.selectOptions(system, 'Old database');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('gives each word of the file its own meaning', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ValueMeanings
        id="outcome"
        legend="What does the file mean by each outcome?"
        values={['Won', 'Lost']}
        options={[{ value: 'awarded', label: 'Awarded' }]}
        meaning={() => ''}
        onChange={onChange}
      />,
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Won' }), 'Awarded');
    expect(onChange).toHaveBeenCalledWith('Won', 'awarded');
  });

  it('starts the name to save under from the matching in use', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SaveMatchingField value={null} onChange={onChange} suggested="Accounts" />);
    await user.click(
      screen.getByRole('checkbox', { name: 'Save this matching for the next file' }),
    );
    expect(onChange).toHaveBeenCalledWith('Accounts');
  });
});

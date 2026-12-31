// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { keyFrom } from './FieldsPage.tsx';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();

const FIELDS = 'GET /console/settings/custom-fields';
const SAVE = 'PUT /console/settings/custom-fields';

const region = {
  key: 'region',
  label: 'Region',
  help: '',
  type: 'choice',
  records: ['organisation', 'grant'],
  classification: 'internal',
  options: [
    { key: 'north', label: 'North' },
    { key: 'south', label: 'South' },
  ],
};

describe('a key made from a name', () => {
  it('is small letters and underscores, unique, and never a name the session owns', () => {
    expect(keyFrom('Region of work', new Set())).toBe('region_of_work');
    expect(keyFrom('Region', new Set(['region']))).toBe('region_2');
    expect(keyFrom('2027 theme!', new Set())).toBe('theme');
    expect(keyFrom('Tenant size', new Set())).toBe('field');
    expect(keyFrom('', new Set(['field']))).toBe('field_2');
  });
});

describe('the own fields settings page', { timeout: 20_000 }, () => {
  it('lists the fields, adds a yes-or-no field with a key from its name, and sends them all', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(administrator()),
      [FIELDS]: ok({ fields: [region] }),
      [SAVE]: (body) => ok(body),
    });
    openConsole('/northfield/settings/fields');
    await heading('Your own fields');
    const first = await screen.findByRole('region', { name: 'Region' });
    expect(within(first).getByText('Key region, which downloads use')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add a field' }));
    const added = screen.getByRole('region', { name: 'Field 2' });
    await user.type(within(added).getByRole('textbox', { name: 'Name' }), 'Match funded');
    await user.selectOptions(
      within(added).getByRole('combobox', { name: 'Kind of value' }),
      'yes_no',
    );
    await user.click(screen.getByRole('button', { name: 'Save fields' }));

    expect(await screen.findByText('Fields saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === SAVE)?.body as {
      fields: { key: string; type: string; records: string[]; options: unknown[] }[];
    };
    expect(body.fields.map(({ key }) => key)).toEqual(['region', 'match_funded']);
    expect(body.fields[1]).toMatchObject({ type: 'yes_no', records: ['grant'], options: [] });
  });

  it('says how many records have a choice before taking it off, and can stop offering it instead (#1153)', async () => {
    const user = userEvent.setup();
    const west = { key: 'west', label: 'West' };
    const sent = stubApi({
      [SESSION]: ok(administrator()),
      [FIELDS]: ok({
        fields: [{ ...region, options: [...region.options, west] }],
        inUse: [{ field: 'region', option: 'west', records: 589 }],
      }),
      [SAVE]: (body) => ok(body),
    });
    openConsole('/northfield/settings/fields');
    const remove = { name: 'Remove choice 3 of Region' };
    await user.click(await screen.findByRole('button', remove));
    const dialog = screen.getByRole('dialog', { name: '589 records have West' });
    await user.click(within(dialog).getByRole('button', { name: 'Stop offering it' }));
    expect(screen.getByText('No longer offered. Records that have it keep it.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save fields' }));
    expect(await screen.findByText('Fields saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === SAVE)?.body as { fields: { options: unknown[] }[] };
    expect(body.fields[0]?.options).toEqual([...region.options, { ...west, retired: true }]);

    await user.click(screen.getByRole('button', { name: 'Offer again choice 3 of Region' }));
    expect(screen.queryByText('No longer offered. Records that have it keep it.')).toBeNull();
    // Nobody has the first choice, so it goes without asking.
    await user.click(screen.getByRole('button', { name: 'Remove choice 1 of Region' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Choice 1' })).toHaveProperty('value', 'South');
  });

  it('gives a new list field two choices to fill in, and drops empty ones on save', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [SESSION]: ok(administrator()),
      [FIELDS]: ok({ fields: [] }),
      [SAVE]: (body) => ok(body),
    });
    openConsole('/northfield/settings/fields');
    expect(await screen.findByText('You have no fields of your own yet.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add a field' }));
    const added = screen.getByRole('region', { name: 'Field 1' });
    await user.type(within(added).getByRole('textbox', { name: 'Name' }), 'Theme');
    await user.selectOptions(
      within(added).getByRole('combobox', { name: 'Kind of value' }),
      'multi_choice',
    );
    const region = screen.getByRole('region', { name: 'Theme' });
    await user.type(within(region).getByRole('textbox', { name: 'Choice 1' }), 'Health');
    await user.type(within(region).getByRole('textbox', { name: 'Choice 2' }), 'Arts');
    await user.click(within(region).getByRole('button', { name: 'Add a choice to Theme' }));
    await user.click(screen.getByRole('button', { name: 'Save fields' }));

    expect(await screen.findByText('Fields saved.')).toBeTruthy();
    const body = sent.find(({ key }) => key === SAVE)?.body as {
      fields: { key: string; options: { key: string; label: string }[] }[];
    };
    expect(body.fields[0]?.key).toBe('theme');
    expect(body.fields[0]?.options).toEqual([
      { key: 'choice_1', label: 'Health' },
      { key: 'choice_2', label: 'Arts' },
    ]);
  });
});

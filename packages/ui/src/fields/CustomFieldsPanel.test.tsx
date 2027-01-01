// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError, staleProblem } from '@pixel-scientists/domain/api';
import type { CustomFieldValues, CustomValues } from '@pixel-scientists/domain/platform';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CustomFieldsPanel, type CustomFieldsPanelProps } from './CustomFieldsPanel.tsx';

afterEach(cleanup);

const details: CustomFieldValues = {
  fields: [
    {
      key: 'region',
      label: 'Region',
      help: '',
      type: 'select',
      records: ['organisation'],
      classification: 'internal',
      options: [
        { key: 'north', label: 'North' },
        { key: 'south', label: 'South' },
        { key: 'coast', label: 'Coast', retired: true },
      ],
    },
    {
      key: 'motto',
      label: 'Motto',
      help: '',
      type: 'text',
      records: ['organisation'],
      classification: 'internal',
      options: [],
    },
  ],
  values: {},
  currency: 'GBP',
  figures: [],
};

async function change(values: CustomValues) {
  const sent: CustomValues[] = [];
  render(
    <CustomFieldsPanel
      id="one"
      load={() => Promise.resolve({ ...details, values })}
      save={(_id, next) => {
        sent.push(next);
        return Promise.resolve({ ...details, values });
      }}
      canEdit
    />,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Change further details' }));
  return { user, sent, region: screen.getByRole('combobox', { name: 'Region' }) };
}

const offered = (region: HTMLElement) =>
  within(region)
    .getAllByRole('option')
    .map((option) => option.textContent);

describe('further details (#1153)', () => {
  it('sends only the fields that were changed, so a value it could not show is never cleared', async () => {
    const { user, sent } = await change({});
    await user.type(screen.getByRole('textbox', { name: 'Motto' }), 'Onwards');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(sent).toEqual([{ motto: 'Onwards' }]);
  });

  it('says so when they were changed since they were read, and saves on a second press', async () => {
    const save = vi
      .fn<CustomFieldsPanelProps['save']>()
      .mockRejectedValueOnce(
        new ProblemError(staleProblem.status, staleProblem.detail, { type: staleProblem.type }),
      )
      .mockResolvedValue(details);
    const updatedAt = '2026-12-20T10:00:00.000Z';
    render(
      <CustomFieldsPanel
        id="one"
        load={() => Promise.resolve({ ...details, updatedAt })}
        save={save}
        canEdit
      />,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change further details' }));
    await user.type(screen.getByRole('textbox', { name: 'Motto' }), 'Onwards');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain(staleProblem.detail);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(save.mock.calls).toEqual([
      ['one', { motto: 'Onwards' }, { openedAt: updatedAt }],
      ['one', { motto: 'Onwards' }, {}],
    ]);
  });

  it('offers a retired choice only on a record that has it', async () => {
    expect(offered((await change({})).region)).toEqual(['Not recorded', 'North', 'South']);
    cleanup();
    const { region } = await change({ region: 'coast' });
    expect(offered(region)).toEqual(['Not recorded', 'North', 'South', 'Coast']);
    expect((region as HTMLSelectElement).value).toBe('coast');
  });
});

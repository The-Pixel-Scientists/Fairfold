// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CustomFieldValues, FigureGroup } from '@pixel-scientists/domain/platform';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { CustomFieldsPanel } from './CustomFieldsPanel.tsx';

afterEach(cleanup);

const group = (about: FigureGroup['about'], change: Partial<FigureGroup> = {}): FigureGroup => ({
  source: 'Risk model',
  about,
  asOf: '2026-12-28',
  readAt: '2026-12-29T06:00:00.000Z',
  figures: [
    {
      field: {
        key: 'wh_band',
        label: 'Risk band',
        help: 'From our 2026 model',
        type: 'select',
        records: [about],
        classification: 'internal',
        options: [{ key: 'c_high', label: 'High' }],
      },
      value: 'c_high',
      tone: 'red',
    },
    {
      field: {
        key: 'wh_spend',
        label: 'Forecast spend',
        help: '',
        type: 'money',
        records: [about],
        classification: 'internal',
        options: [],
      },
      value: 120_050,
      tone: null,
    },
  ],
  ...change,
});

const show = (figures: FigureGroup[]) => {
  const values: CustomFieldValues = { fields: [], values: {}, currency: 'GBP', figures };
  render(
    <CustomFieldsPanel
      id="1"
      load={() => Promise.resolve(values)}
      save={() => Promise.reject(new Error('Nothing here can be saved.'))}
      canEdit
    />,
  );
};

describe('figures from the warehouse on a record', () => {
  it('say what they are, where they came from and what day they are for, with nothing to change', async () => {
    show([group('organisation')]);
    const panel = within(
      await screen.findByRole('region', { name: 'Figures from your warehouse' }),
    );
    expect(panel.getByText('High').closest('[data-tone]')?.getAttribute('data-tone')).toBe(
      'danger',
    );
    expect(panel.getByText('£1,200.50')).toBeTruthy();
    expect(panel.getByText('From our 2026 model')).toBeTruthy();
    expect(panel.getByText('From Risk model, as at 28 December 2026')).toBeTruthy();
    expect(panel.queryByRole('heading', { level: 3 })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Further details')).toBeNull();
  });

  it('say which are the grant’s and which its organisation’s, and when they were read', async () => {
    show([group('grant', { asOf: null }), group('organisation')]);
    await screen.findByRole('heading', { level: 3, name: 'About this application or grant' });
    expect(screen.getByRole('heading', { level: 3, name: 'About the organisation' })).toBeTruthy();
    expect(screen.getByText(/^From Risk model, read on 29 December 2026/)).toBeTruthy();
  });
});

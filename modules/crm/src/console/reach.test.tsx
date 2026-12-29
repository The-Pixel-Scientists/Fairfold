// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch } from './harness.test.tsx';

const NONE = { three: 0, six: 0, year: 0, older: 0, never: 0 };

const reach = {
  today: '2026-12-29',
  grants: true,
  groups: [
    { standing: 'live', organisations: 4, spoken: { ...NONE, three: 1, older: 1, never: 2 } },
    { standing: 'funded', organisations: 0, spoken: NONE },
    { standing: 'applied', organisations: 5, spoken: { ...NONE, never: 5 } },
    { standing: 'never', organisations: 1, spoken: { ...NONE, six: 1 } },
  ],
  months: [{ month: '2026-12', call: 1, meeting: 1, email: 0 }],
  links: [{ label: 'Partner', from: 'organisation', links: 1, organisations: 2 }],
  linked: 2,
  introductions: {
    organisations: 1,
    first: [
      {
        id: id(1),
        name: 'Larkspur Lunch Club',
        standing: 'never',
        through: [{ id: id(2), name: 'Harbour Trust' }],
      },
    ],
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the relationships page', () => {
  it('sets who was spoken to against who is funded, and opens the list behind each figure', async () => {
    stubFetch({ 'GET /console/crm/reach': { status: 200, body: reach } });
    open('/crm/relationships', session([]));
    const glance = await screen.findByRole('group', { name: 'Your relationships at a glance' });
    expect(glance.textContent).toContain('3 organisations with a live grant and no contact');
    const cell = screen.getByRole('link', { name: '2, No contact recorded, Has a live grant' });
    expect(cell.getAttribute('href')).toContain('standing=live&spoken=never');
    // A group with nobody in it has no row.
    expect(screen.queryByRole('rowheader', { name: /none live/ })).toBeNull();
    const introductions = screen.getByRole('region', {
      name: 'Never funded, but linked to somebody you have',
    });
    expect(within(introductions).getByRole('link', { name: 'Harbour Trust' })).toBeTruthy();
  });

  it('shows one row, and nothing about funding, without grants', async () => {
    const group = { standing: null, organisations: 3, spoken: { ...NONE, never: 3 } };
    const body = { ...reach, grants: false, groups: [group] };
    stubFetch({ 'GET /console/crm/reach': { status: 200, body } });
    open('/crm/relationships', session([]));
    expect(await screen.findByRole('rowheader', { name: /Every organisation/ })).toBeTruthy();
    expect(screen.queryByText('Never awarded a grant')).toBeNull();
    expect(screen.queryByText(/linked to somebody you have/)).toBeNull();
  });
});

describe('the organisations behind a figure', () => {
  it('lists them by the filters in the address, and reads again when one changes', async () => {
    const row = {
      id: id(2),
      name: 'Harbour Trust',
      standing: 'live',
      lastSpoken: { on: '2025-03-02', kind: 'call' },
      linkedTo: [],
    };
    const body = { total: 1, organisations: [row], nextCursor: null };
    const none = { total: 0, organisations: [], nextCursor: null };
    stubFetch({
      'GET /console/crm/reach/organisations?standing=live&spoken=older': { status: 200, body },
      'GET /console/crm/reach/organisations?standing=live': { status: 200, body: none },
    });
    open('/crm/relationships/organisations?standing=live&spoken=older', session([]));
    expect(await screen.findByRole('cell', { name: '2 March 2025, call' })).toBeTruthy();
    expect(
      screen.getByText('1 organisation, with a live grant, last spoken to over a year ago'),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Last spoken to'), { target: { value: '' } });
    expect(await screen.findByText('No organisation matches')).toBeTruthy();
    await waitFor(() => {
      expect(window.location.search).toBe('?standing=live');
    });
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A vote's page and the links that open it (ADR 0068). Every name is invented.

import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stubApi } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const VOTE = '3a5c7e9b-1d2f-4a4b-8c6d-0e1f2a3b4c5d';
const PUBLIC = `/public/tenants/northfield/votes/${VOTE}`;
const vote = {
  funder: 'Northfield Foundation',
  title: 'Harbour Pot: you decide',
  introduction: '',
  eligibility: 'I live in Northfield.',
  kind: 'one',
  maxChoices: 1,
  budgetMinor: null,
  currency: 'GBP',
  opensAt: '2026-12-01T09:00:00.000Z',
  closesAt: '2027-01-15T17:00:00.000Z',
  timeZone: 'Europe/London',
  signUp: true,
  asksPostcode: true,
  state: 'open',
  options: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Hot breakfasts on the quay',
      summary: '',
      costMinor: null,
      goesForward: null,
    },
  ],
  results: null,
  outcomeNote: null,
};

describe('the voting page', () => {
  it('starts again with another voting link opened in the same tab', async () => {
    stubApi({
      [`GET ${PUBLIC}`]: ok(vote),
      [`POST ${PUBLIC}/voter`]: (body) =>
        ok({ voter: (body as { key: string }).key === 'old-key' ? 'voted' : 'ready' }),
    });
    openPortal(`/northfield/votes/${VOTE}#old-key`);
    expect(await screen.findByText(/has already been used to vote/)).toBeTruthy();
    expect(screen.getByText(/We do not keep it\./)).toBeTruthy();

    // A link to a box on the page is no key.
    act(() => {
      window.location.hash = '#email';
    });
    act(() => {
      window.location.hash = '#new-key';
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'Your vote' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

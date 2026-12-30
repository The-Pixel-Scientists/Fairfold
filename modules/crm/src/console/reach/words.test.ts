// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import type { Reach } from '../../contracts/index.ts';
import {
  linksTakeaway,
  listSays,
  monthsTakeaway,
  organisationsBehind,
  share,
  spokenTakeaway,
} from './words.ts';

const NONE = { three: 0, six: 0, year: 0, older: 0, never: 0 };

const reach = (change: Partial<Reach> = {}): Reach => ({
  today: '2026-12-29',
  grants: true,
  groups: [
    { standing: 'live', organisations: 10, spoken: { ...NONE, three: 2, year: 1, never: 7 } },
  ],
  months: [],
  links: [],
  linked: 0,
  introductions: { organisations: 0, first: [] },
  ...change,
});

it('never rounds a few to none, or most to all', () => {
  expect([share(4, 1200), share(1196, 1200), share(1, 4), share(3, 3), share(0, 0)]).toEqual([
    'Under 1%',
    'Over 99%',
    '25%',
    '100%',
    '0%',
  ]);
});

it('leads with the live grants nobody has spoken to', () => {
  expect(spokenTakeaway(reach())).toBe(
    'Of 10 organisations with a live grant, 7 had no call, meeting or email recorded in the last 12 months.',
  );
  const every = { standing: null, organisations: 3, spoken: { ...NONE, six: 3 } };
  expect(spokenTakeaway(reach({ grants: false, groups: [every] }))).toBe(
    'Somebody has spoken to all 3 organisations in the last 12 months.',
  );
});

it('says how much was recorded, and how many are linked', () => {
  expect(monthsTakeaway([{ month: '2026-12', call: 1, meeting: 0, email: 2 }])).toBe(
    '1 call, 0 meetings and 2 emails were recorded in the last 12 months.',
  );
  expect(monthsTakeaway([])).toBe('No call, meeting or email was recorded in the last 12 months.');
  expect(linksTakeaway(reach())).toBe('No link to an organisation is recorded yet.');
  const links = [{ label: 'Partner', from: 'organisation', links: 1, organisations: 2 }] as const;
  expect(linksTakeaway(reach({ linked: 2, links: [...links] }))).toBe(
    '2 organisations are linked to another.',
  );
});

it('says what a list shows, and where it is', () => {
  expect(listSays({ standing: 'live', spoken: 'quiet' }, 7)).toBe(
    '7 organisations, with a live grant, with no contact recorded in the last 12 months',
  );
  expect(organisationsBehind({ standing: 'live', spoken: 'quiet' })).toBe(
    '/crm/relationships/organisations?standing=live&spoken=quiet',
  );
  expect(organisationsBehind({})).toBe('/crm/relationships/organisations');
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { bidInputSchema } from './bids.ts';
import { finderMessages } from './messages.ts';

const OWNER = '3c1f6d2e-58a1-4c55-9d5e-0e5c1f2a7b10';

it('asks for a funder when a bid is sent with none chosen, not for a valid id', () => {
  const sent = bidInputSchema.safeParse({
    title: 'A year of Saturdays',
    funderId: '',
    fundId: null,
    ownerId: OWNER,
    summary: '',
    currency: 'GBP',
    askedMinor: null,
    startsOn: null,
    endsOn: null,
    deadlineOn: null,
    expectedOn: null,
  });
  expect(sent.success).toBe(false);
  expect(sent.error?.issues.map(({ path, message }) => [path.join('.'), message])).toEqual([
    ['funderId', finderMessages.funder],
  ]);
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { nextAction } from './OverviewPage.tsx';

const ID = '00000000-0000-4000-8000-000000000002';

it('puts a person waiting for a reply first, and a hold to look at only for someone who may open it', () => {
  const requests = {
    open: 1,
    overdue: 0,
    dueThisWeek: 0,
    dueThisMonth: 1,
    dueLater: 0,
    paused: 0,
    closedLast90Days: 0,
    awaitingReply: 1,
    awaitingFirst: ID,
    holdsOpen: 1,
    holdsToReview: 1,
    soonest: [],
  };
  const parts = { requests, breaches: null, dpias: null, holds: true, regulator: 'ICO' };
  expect(nextAction(parts)).toEqual({
    text: 'Reply to the person waiting to hear from you about their request.',
    to: `/privacy?view=request&id=${ID}`,
  });
  expect(nextAction({ ...parts, requests: { ...requests, awaitingReply: 3 } })).toEqual({
    text: '3 people are waiting to hear from you about a request. Reply first to the one due soonest.',
    to: `/privacy?view=request&id=${ID}`,
  });
  const answered = { ...requests, awaitingReply: 0, awaitingFirst: null };
  expect(nextAction({ ...parts, requests: answered })?.to).toBe('/privacy?view=holds');
  expect(nextAction({ ...parts, requests: answered, holds: false })).toBeNull();
});

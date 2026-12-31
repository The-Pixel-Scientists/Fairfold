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

  // A breach the regulator should have heard of comes before all of them.
  const late = { id: ID, becameAwareAt: '2026-12-21T09:00:00.000Z', hoursRemaining: -170 };
  const steps = { assess: 0, tell_ico: 1, tell_people: 0, done: 0 };
  const breaches = { steps, clockRunning: [{ ...late, step: 'tell_ico' as const }] };
  expect(nextAction({ ...parts, breaches })).toEqual({
    text: 'Tell the ICO: the 72 hours to tell the ICO of a breach ended 7 days ago.',
    to: `/privacy?view=breach&id=${ID}`,
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { assignment } from '../assessment/fixtures.ts';
import { api as decisionApi, list, row } from '../decisions/fixtures.ts';
import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, detail, ids, manager, ok, page, programmes, stages } from './fixtures.ts';
import type { Handlers } from './fixtures.ts';

setUpConsoleTests();

const stage = {
  intake: { id: ids.intake, name: 'Intake' },
  review: { id: ids.review, name: 'Review' },
  decision: { id: ids.decision, name: 'Decision' },
};

const to = (next: { id: string; name: string }, label: string) => ({
  stage: next,
  label,
  signOff: false,
});

/** What the page reads for a submission at a stage, with the ways it may move from there. */
function reads(
  at: { id: string; name: string },
  next: readonly ReturnType<typeof to>[],
  more: Handlers = {},
) {
  const one = detail({ stage: at });
  stubApi({
    ...manager(),
    [api.programmes]: ok(programmes),
    [api.stages]: ok({ stages }),
    [api.one(one.id)]: ok(one),
    [api.files(one.id)]: ok({ attachments: [] }),
    [api.assignments(one.id)]: ok({ assignments: [] }),
    [api.list()]: ok(page([one])),
    [`GET /console/submissions/${one.id}/flow`]: ok({ next, waiting: null }),
    [decisionApi.list]: ok(list([row(1, { organisation: one.organisation, stage: at })])),
    ...more,
  });
  openConsole(`/northfield/submissions/${one.id}`);
  return one;
}

/** The names of the page's solid buttons: the ones that say "do this next". */
const mainButtons = () =>
  within(screen.getByRole('main'))
    .getAllByRole('button')
    .filter((button) => button.classList.contains('bg-accent'))
    .map((button) => button.textContent);

/** Waits until the three cards that can hold the main button have loaded. */
async function loaded() {
  await screen.findByRole('button', { name: 'Record decision' });
  await screen.findByRole('button', { name: 'Assign reviewers' });
  await within(await screen.findByRole('region', { name: 'Next step' })).findAllByRole('button');
}

describe("a submission's main button", () => {
  it('is the one way forward at a stage with no reviews', async () => {
    reads(stage.intake, [to(stage.review, 'Send to review')]);
    await loaded();

    await waitFor(() => {
      expect(mainButtons()).toEqual(['Send to review']);
    });
  });

  it('is assigning reviewers at a review stage with nobody on it yet', async () => {
    reads(stage.review, [
      to(stage.intake, 'Back to intake'),
      to(stage.decision, 'Send to decision'),
    ]);
    await loaded();

    await waitFor(() => {
      expect(mainButtons()).toEqual(['Assign reviewers']);
    });
  });

  it('is the way forward once the review stage has its reviewers, and never the way back', async () => {
    const one = detail({ stage: stage.review });
    reads(
      stage.review,
      [to(stage.intake, 'Back to intake'), to(stage.decision, 'Send to decision')],
      { [api.assignments(one.id)]: ok({ assignments: [assignment(1)] }) },
    );
    await loaded();

    await waitFor(() => {
      expect(mainButtons()).toEqual(['Send to decision']);
    });
  });

  it('is recording the decision at the last stage, where the only move is back', async () => {
    reads(stage.decision, [to(stage.review, 'Back to review')]);
    await loaded();

    await waitFor(() => {
      expect(mainButtons()).toEqual(['Record decision']);
    });
  });

  it('is nothing when there are several ways forward to choose between', async () => {
    reads(stage.intake, [
      to(stage.review, 'Send to review'),
      to(stage.decision, 'Skip to decision'),
    ]);
    await loaded();

    expect(mainButtons()).toEqual([]);
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { assignment } from '../assessment/fixtures.ts';
import { api as decisionApi, list, row } from '../decisions/fixtures.ts';
import { stored } from '../forms/fixtures.ts';
import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, detail, ids, manager, ok, page, programmes, stages, uuid } from './fixtures.ts';
import type { Handlers } from './fixtures.ts';

setUpConsoleTests();

const stage = {
  intake: { id: ids.intake, name: 'Intake' },
  review: { id: ids.review, name: 'Review' },
  decision: { id: ids.decision, name: 'Decision' },
};

/** A form that stops nobody: it asks no eligibility question. */
const plainForm = stored({
  sections: [
    {
      id: 's_project',
      title: 'Your project',
      fields: [{ id: 'f_story', type: 'long_text', label: 'What will you do with the money?' }],
    },
  ],
});

/** A submission nobody has an eligibility check on record for. */
const unchecked: Parameters<typeof detail>[0] = {
  eligibility: null,
  eligibilityChecks: [],
  answers: {},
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
  change: Parameters<typeof detail>[0] = {},
) {
  const one = detail({ stage: at, ...change });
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

describe("a submission's next step", () => {
  const nextStep = async () =>
    (await screen.findByText('Next step:')).parentElement?.textContent ?? '';

  it('is assigning reviewers at a review stage with nobody on it, not moving on', async () => {
    reads(stage.review, [to(stage.decision, 'Send to decision')]);
    await loaded();

    await waitFor(async () => {
      expect(await nextStep()).toBe('Next step: Assign reviewers');
    });
  });

  it('is moving on once the stage has its reviewers', async () => {
    const one = detail({ stage: stage.review });
    reads(stage.review, [to(stage.decision, 'Send to decision')], {
      [api.assignments(one.id)]: ok({ assignments: [assignment(1)] }),
    });
    await loaded();

    expect(await nextStep()).toBe('Next step: Ready to move on');
  });

  it('is checking eligibility where the form asks and no check is on record', async () => {
    reads(stage.review, [to(stage.decision, 'Send to decision')], {}, unchecked);
    await loaded();

    expect(await nextStep()).toBe('Next step: Check eligibility');
    expect(screen.getByText('Not checked')).toBeTruthy();
  });

  it('never is checking eligibility where the form asks no eligibility question', async () => {
    const user = userEvent.setup();
    const unasked = { ...unchecked, form: { id: uuid(301), version: 1, definition: plainForm } };
    reads(stage.review, [to(stage.decision, 'Send to decision')], {}, unasked);
    await loaded();

    await waitFor(async () => {
      expect(await nextStep()).toBe('Next step: Assign reviewers');
    });
    expect(screen.getByText('No eligibility questions in this round')).toBeTruthy();
    expect(screen.queryByText('Not checked')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Eligibility' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'No eligibility questions in this round' }),
    ).toBeTruthy();
  });

  it('is moving on with no eligibility question, once the stage has its reviewers', async () => {
    const unasked = { ...unchecked, form: { id: uuid(301), version: 1, definition: plainForm } };
    const one = detail({ stage: stage.review });
    reads(
      stage.review,
      [to(stage.decision, 'Send to decision')],
      { [api.assignments(one.id)]: ok({ assignments: [assignment(1)] }) },
      unasked,
    );
    await loaded();

    expect(await nextStep()).toBe('Next step: Ready to move on');
  });
});

describe('a submission whose applicant has been told the decision', () => {
  const told = { decision: { outcome: 'accepted', released: true } } as const;

  it('offers no way back to an earlier stage', async () => {
    reads(stage.decision, [to(stage.review, 'Back to review')], {}, told);

    const panel = await screen.findByRole('region', { name: 'Next step' });
    expect(
      await within(panel).findByText(
        'The decision has been sent, and the round’s flow has no move onward from here.',
      ),
    ).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Back to review' })).toBeNull();
  });

  it('still offers a move onward, where the round has stages after the decision', async () => {
    reads(
      stage.review,
      [to(stage.intake, 'Back to intake'), to(stage.decision, 'Send to decision')],
      {},
      told,
    );

    const panel = await screen.findByRole('region', { name: 'Next step' });
    expect(await within(panel).findByRole('button', { name: 'Send to decision' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Back to intake' })).toBeNull();
  });
});

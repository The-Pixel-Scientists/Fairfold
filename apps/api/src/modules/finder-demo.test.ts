// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo starts the charity's Bid Manager as a new workspace would be. The
// seed cannot import a module, so it holds copies, and this is what stops
// them drifting apart.

import { bidWorkflow } from '@pixel-scientists/finder/contracts';
import { usualChoices, usualFitQuestions, usualStages } from '@pixel-scientists/finder/server';
import { describe, expect, it } from 'vitest';

import {
  bidChoices,
  bidStages,
  fitQuestions,
  shippedBidWorkflow,
} from '../../../../packages/db/seed/scenarios/demo/bids.ts';

describe('the demo’s bids', () => {
  it('are signed off as Bid Manager ships it', () => {
    expect(shippedBidWorkflow).toEqual(bidWorkflow);
  });

  it('start from the usual stages, fit questions and lists', () => {
    expect(bidStages.map(([name, kind]) => ({ name, kind }))).toEqual(usualStages);
    expect(
      fitQuestions.map(([question, guidance, weight, must]) => ({
        question,
        guidance,
        weight,
        must,
      })),
    ).toEqual(usualFitQuestions);
    expect(bidChoices).toEqual(usualChoices);
  });
});

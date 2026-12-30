// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { budgetMoveWorkflow, fundSettingsSchema } from '@pixel-scientists/funds/contracts';
import { describe, expect, it } from 'vitest';

import {
  demoFundTypes,
  shippedBudgetMoveWorkflow,
} from '../../../../packages/db/seed/scenarios/demo/funds.ts';

describe("the demo's funds", () => {
  it('store the approval of a move as Fund Accounting ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedBudgetMoveWorkflow).toEqual(workflowDefinitionSchema.parse(budgetMoveWorkflow));
  });

  it('use types the settings accept', () => {
    expect(
      fundSettingsSchema.parse({ types: demoFundTypes, warnDays: 90, incomeFundId: null }).types,
    ).toEqual(demoFundTypes);
  });
});

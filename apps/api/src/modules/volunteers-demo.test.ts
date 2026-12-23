// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { expenseClaimWorkflow } from '@pixel-scientists/volunteers/contracts';
import { describe, expect, it } from 'vitest';

import { shippedExpenseClaimWorkflow } from '../../../../packages/db/seed/scenarios/demo/volunteers.ts';

describe("the demo's volunteers", () => {
  it('store the expense claim approval as Volunteers ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedExpenseClaimWorkflow).toEqual(
      workflowDefinitionSchema.parse(expenseClaimWorkflow),
    );
  });
});

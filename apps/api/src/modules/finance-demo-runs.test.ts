// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { paymentRunWorkflow } from '@pixel-scientists/finance/contracts';
import { describe, expect, it } from 'vitest';

import { shippedPaymentRunWorkflow } from '../../../../packages/db/seed/scenarios/demo/runs.ts';

describe("the demo's payment runs", () => {
  it('store the payment run approval as Payments ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedPaymentRunWorkflow).toEqual(workflowDefinitionSchema.parse(paymentRunWorkflow));
  });
});

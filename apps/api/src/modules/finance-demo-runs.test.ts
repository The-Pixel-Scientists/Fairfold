// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { bankDetailsWorkflow, paymentRunWorkflow } from '@pixel-scientists/finance/contracts';
import { describe, expect, it } from 'vitest';

import {
  shippedBankDetailsWorkflow,
  shippedPaymentRunWorkflow,
} from '../../../../packages/db/seed/scenarios/demo/runs.ts';

describe("the demo's payment runs", () => {
  it('store the bank details approval as Payments ships it', () => {
    expect(shippedBankDetailsWorkflow).toEqual(workflowDefinitionSchema.parse(bankDetailsWorkflow));
  });

  it('store the payment run approval as Payments ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedPaymentRunWorkflow).toEqual(workflowDefinitionSchema.parse(paymentRunWorkflow));
  });
});

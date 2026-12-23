// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { writeOffWorkflow } from '@pixel-scientists/finance/contracts';
import { describe, expect, it } from 'vitest';

import { practiceItems } from '../../../../modules/finance/src/server/accounts/practice.ts';
import { shippedPracticeItems } from '../../../../packages/db/seed/scenarios/demo/accounts.ts';
import { shippedWriteOffWorkflow } from '../../../../packages/db/seed/scenarios/demo/owed.ts';

// The seed cannot import a module, so it writes both out itself.
describe("the demo's money owed and accounts link", () => {
  it('store the approval of a write-off as Payments ships it', () => {
    expect(shippedWriteOffWorkflow).toEqual(workflowDefinitionSchema.parse(writeOffWorkflow));
  });

  it('hold what practice accounts hold', () => {
    expect(shippedPracticeItems).toEqual(practiceItems);
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { programmeCaseWorkflow, variationWorkflow } from '@pixel-scientists/grants/contracts';
import { describe, expect, it } from 'vitest';

import { shippedProgrammeCaseWorkflow } from '../../../../packages/db/seed/scenarios/demo/approvals.ts';
import { shippedVariationWorkflow } from '../../../../packages/db/seed/scenarios/demo/terms.ts';

describe("the demo's approvals", () => {
  it('stores the programme case approval as grants ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedProgrammeCaseWorkflow).toEqual(
      workflowDefinitionSchema.parse(programmeCaseWorkflow),
    );
  });

  it('stores the variation approval as grants ships it', () => {
    expect(shippedVariationWorkflow).toEqual(workflowDefinitionSchema.parse(variationWorkflow));
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { programmeCaseWorkflow } from '@pixel-scientists/grants/contracts';
import { describe, expect, it } from 'vitest';

import { shippedProgrammeCaseWorkflow } from '../../../../packages/db/seed/scenarios/demo/approvals.ts';

describe("the demo's waiting approval", () => {
  it('stores the programme case approval as grants ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedProgrammeCaseWorkflow).toEqual(
      workflowDefinitionSchema.parse(programmeCaseWorkflow),
    );
  });
});

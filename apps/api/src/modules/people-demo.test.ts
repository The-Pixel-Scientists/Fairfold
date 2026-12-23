// SPDX-License-Identifier: AGPL-3.0-or-later

import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { vacancyWorkflow } from '@pixel-scientists/people/contracts';
import { describe, expect, it } from 'vitest';

import { shippedVacancyWorkflow } from '../../../../packages/db/seed/scenarios/demo/recruitment.ts';

describe("the demo's vacancies", () => {
  it('store the approval to recruit as Recruitment ships it', () => {
    // The seed cannot import a module, so it writes the workflow out itself.
    expect(shippedVacancyWorkflow).toEqual(workflowDefinitionSchema.parse(vacancyWorkflow));
  });
});

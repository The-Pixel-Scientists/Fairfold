// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  buyingRulesSchema,
  contractWarnings,
  purchaseWarnings,
  purchaseWorkflow,
  wordsSchema,
} from '@pixel-scientists/dca/contracts';
import { workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';
import { describe, expect, it } from 'vitest';

import { shippedPurchaseWorkflow } from '../../../../packages/db/seed/scenarios/demo/activities.ts';
import {
  demoActivityWords,
  demoBuyingRules,
  demoProjects,
  programmeActivities,
} from '../../../../packages/db/seed/scenarios/demo/activities-data.ts';
import type { DemoProject } from '../../../../packages/db/seed/scenarios/demo/activities-data.ts';

describe("the demo's projects", () => {
  // The seed cannot import a module, so it writes these out itself.
  it('store the approval of a purchase as Activities ships it', () => {
    expect(shippedPurchaseWorkflow).toEqual(workflowDefinitionSchema.parse(purchaseWorkflow));
  });

  it('use words and buying rules the settings accept', () => {
    expect(wordsSchema.parse(demoActivityWords)).toEqual(demoActivityWords);
    expect(buyingRulesSchema.parse(demoBuyingRules)).toEqual(demoBuyingRules);
  });

  it('name only words on those lists and warnings the checks give', () => {
    const keys = (list: keyof typeof demoActivityWords) =>
      new Set<string>(demoActivityWords[list].map(({ key }) => key));
    const categories = keys('costCategories');
    const activities = keys('activities');
    for (const key of Object.values(programmeActivities)) expect(activities).toContain(key);
    for (const project of Object.values<DemoProject>(demoProjects)) {
      expect(keys('kinds')).toContain(project.kind);
      expect(keys('stages')).toContain(project.stage);
      if (project.activity !== null) expect(activities).toContain(project.activity);
      const purchases = project.purchases ?? [];
      const contracts = [
        ...(project.contracts ?? []),
        ...purchases.flatMap(({ contract }) => (contract === undefined ? [] : [contract])),
      ];
      const used = [
        ...(project.budget ?? []).map(([key]) => key),
        ...(project.costs ?? []).map(([key]) => key),
        ...purchases.map(({ category }) => category),
        ...contracts.map(({ category }) => category),
      ];
      for (const key of used) expect(categories).toContain(key);
      for (const [, role] of project.team ?? []) expect(keys('teamRoles')).toContain(role);
      for (const [, role] of project.partners ?? []) expect(keys('partnerRoles')).toContain(role);
      for (const { put } of purchases) {
        for (const code of put?.warnings ?? []) expect(purchaseWarnings).toContain(code);
      }
      for (const contract of contracts) {
        for (const code of contract.warnings ?? []) expect(contractWarnings).toContain(code);
        const due = contract.payments.reduce((sum, [, pounds]) => sum + pounds, 0);
        expect(due, contract.reference).toBe(contract.pounds);
      }
    }
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  decisionReasonsInputSchema,
  shippedDecisionReasons,
} from '@pixel-scientists/grants/contracts';
import { describe, expect, it } from 'vitest';

import { demoDecisionReasons } from '../../../../packages/db/seed/scenarios/demo/decisions.ts';

describe("the demo's reasons for decisions", () => {
  it('are a list the settings accept', () => {
    expect(decisionReasonsInputSchema.parse({ reasons: demoDecisionReasons }).reasons).toEqual(
      demoDecisionReasons,
    );
  });

  it('keep what ships, and add the funder’s own', () => {
    // The seed cannot import a module, so it writes the list out itself.
    const shipped = new Set(shippedDecisionReasons.map(({ key }) => key));
    expect(demoDecisionReasons.filter(({ key }) => shipped.has(key))).toEqual(
      shippedDecisionReasons,
    );
    expect(demoDecisionReasons.length).toBeGreaterThan(shippedDecisionReasons.length);
  });
});

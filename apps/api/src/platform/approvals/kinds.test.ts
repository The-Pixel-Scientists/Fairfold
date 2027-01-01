// SPDX-License-Identifier: AGPL-3.0-or-later

import { allNeedsOf, DECIDING, type Permission } from '@pixel-scientists/domain/platform';
import { checkApprovalDecision } from '@pixel-scientists/domain/workflow';
import { describe, expect, it } from 'vitest';

import { approvalKinds } from './kinds.ts';

const REQUEST = { status: 'pending', requestedBy: 'requester', requiredApprovals: 1 } as const;

describe('the approval steps the tools ship', () => {
  const steps = approvalKinds.flatMap(({ definition }) =>
    definition.approvalSteps.map((step) => ({ step, key: definition.key })),
  );

  // What the role form says a permission needs must be what the decision checks (#1190).
  it.each(steps)(
    '$key: its permission decides with what it is said to need, not alone',
    ({ step }) => {
      const needs = allNeedsOf(step.permission);
      expect(needs).toContain(DECIDING);
      const decide = (held: readonly Permission[]) =>
        checkApprovalDecision(step, REQUEST, [], {
          membershipId: 'approver',
          permissions: new Set(held),
        });
      expect(decide([step.permission])).toEqual({ allowed: false, reason: 'not_permitted' });
      expect(decide([step.permission, ...needs])).toEqual({ allowed: true });
    },
  );
});

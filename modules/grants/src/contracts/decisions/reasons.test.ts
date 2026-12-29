// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { decisionInputSchema } from './inputs.ts';
import { decisionReasonsInputSchema, shippedDecisionReasons } from './reasons.ts';

const says = (reasons: unknown) =>
  decisionReasonsInputSchema.safeParse({ reasons }).error?.issues.map(({ message }) => message);
const reason = (key: string, label: string) => ({ key, label, about: '', used: true });

describe('the list of reasons', () => {
  it('ships one that can be saved as it stands', () => {
    expect(decisionReasonsInputSchema.safeParse({ reasons: shippedDecisionReasons }).success).toBe(
      true,
    );
  });

  it('refuses none, a blank name, the same name twice and hidden characters', () => {
    expect(says([])).toEqual(['Keep at least one reason.']);
    expect(says([reason('a', ' ')])).toEqual(['Give the reason a name.']);
    expect(says([reason('a', 'Late'), reason('b', 'late')])).toEqual([
      'Two reasons have this name. Give each its own.',
    ]);
    expect(says([reason('a', 'La\u200bte')])).toEqual(['Remove hidden characters.']);
  });
});

describe('a decision with reasons and feedback', () => {
  it('takes both for a decline, and feedback alone for an award', () => {
    const feedback = 'Tell us who will use it.\r\nThen apply again. ';
    expect(
      decisionInputSchema.parse({ outcome: 'declined', reasons: ['other'], feedback }),
    ).toEqual({
      outcome: 'declined',
      reasons: ['other'],
      feedback: 'Tell us who will use it.\nThen apply again.',
    });
    const award = { outcome: 'accepted', amount: { amountMinor: 100, currency: 'GBP' } };
    expect(decisionInputSchema.safeParse({ ...award, feedback }).success).toBe(true);
    expect(decisionInputSchema.safeParse({ ...award, reasons: ['other'] }).success).toBe(false);
  });

  it('refuses the same reason twice', () => {
    expect(
      decisionInputSchema.safeParse({ outcome: 'declined', reasons: ['other', 'other'] }).success,
    ).toBe(false);
  });
});

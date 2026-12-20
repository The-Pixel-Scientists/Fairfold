// SPDX-License-Identifier: AGPL-3.0-or-later

import { messageForIssue } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import {
  approvedBy,
  covers,
  delegationRuleInputSchema,
  inForce,
  type DelegationAnswer,
  type DelegationRule,
} from './delegations.ts';
import { governanceMessages } from './messages.ts';

const input = {
  duty: 'Approve a grant award',
  action: 'award',
  ceilingMinor: 1_000_000,
  approvers: 2,
  holderKind: 'role',
  holder: 'programme_manager',
  note: '',
};

const rule = (change: Partial<DelegationRule>): DelegationRule => ({
  id: '018f4e5a-0000-7000-8000-000000000001',
  duty: 'Approve a grant award',
  action: 'award',
  ceilingMinor: 1_000_000,
  currency: 'GBP',
  approvers: 2,
  holderKind: 'role',
  holder: 'programme_manager',
  holderName: 'Programme manager',
  note: '',
  endsOn: null,
  daysLeft: null,
  createdAt: '2026-12-06T12:00:00.000Z',
  updatedAt: '2026-12-06T12:00:00.000Z',
  ...change,
});

const firstMessage = (value: unknown) => {
  const result = delegationRuleInputSchema.safeParse(value);
  const issue = result.success ? undefined : result.error.issues[0];
  return issue === undefined ? null : messageForIssue(issue);
};

describe('a delegation rule', () => {
  it('takes a duty in any words, with or without an approval and a ceiling', () => {
    expect(delegationRuleInputSchema.parse(input)).toEqual({ ...input, endsOn: null });
    const open = { ...input, duty: 'Sign a lease', action: null, ceilingMinor: null };
    expect(delegationRuleInputSchema.parse(open)).toEqual({ ...open, endsOn: null });
  });

  it('may end on a given day, or never', () => {
    const ending = { ...input, endsOn: '2027-03-31' };
    expect(delegationRuleInputSchema.parse(ending)).toEqual(ending);
    expect(delegationRuleInputSchema.safeParse({ ...input, endsOn: '31/03/2027' }).success).toBe(
      false,
    );
  });

  it('holds through its last day, and not after', () => {
    expect(inForce({ daysLeft: null })).toBe(true);
    expect(inForce({ daysLeft: 30 })).toBe(true);
    expect(inForce({ daysLeft: 0 })).toBe(true);
    expect(inForce({ daysLeft: -1 })).toBe(false);
  });

  it.each([
    [{ ...input, duty: ' ' }, governanceMessages.duty],
    [{ ...input, action: 'spend' }, governanceMessages.action],
    [{ ...input, ceilingMinor: 10.5 }, governanceMessages.ceiling],
    [{ ...input, ceilingMinor: -1 }, governanceMessages.ceiling],
    [{ ...input, approvers: 0 }, governanceMessages.approvers],
    [{ ...input, holderKind: 'person' }, governanceMessages.holderKind],
    [{ ...input, holder: 'Finance Director' }, governanceMessages.holder],
  ])('refuses %j in plain words', (value, message) => {
    expect(firstMessage(value)).toBe(message);
  });

  it('covers an amount up to and including its ceiling, and any amount with none', () => {
    expect(covers({ ceilingMinor: 1000 }, 1000)).toBe(true);
    expect(covers({ ceilingMinor: 1000 }, 1001)).toBe(false);
    expect(covers({ ceilingMinor: null }, 99_999_999_999)).toBe(true);
  });
});

describe('approvedBy', () => {
  const manager = { roles: ['programme_manager'], teamIds: [] };
  const analyst = { roles: ['analyst'], teamIds: ['team-a'] };

  it('takes any two people where the organisation has set no rule', () => {
    const answer: DelegationAnswer = { source: 'default', approvers: 2, rules: [] };
    expect(approvedBy(answer, [analyst])).toBe(false);
    expect(approvedBy(answer, [analyst, manager])).toBe(true);
  });

  it('takes enough holders of one rule, by role or by team', () => {
    const byRole: DelegationAnswer = { source: 'rules', approvers: null, rules: [rule({})] };
    expect(approvedBy(byRole, [manager, analyst])).toBe(false);
    expect(approvedBy(byRole, [manager, manager])).toBe(true);
    const byTeam: DelegationAnswer = {
      source: 'rules',
      approvers: null,
      rules: [rule({ holderKind: 'team', holder: 'team-a', approvers: 1 })],
    };
    expect(approvedBy(byTeam, [manager])).toBe(false);
    expect(approvedBy(byTeam, [analyst])).toBe(true);
  });

  it('is never satisfied by people where no rule covers the amount, or a board holds it', () => {
    const none: DelegationAnswer = { source: 'rules', approvers: null, rules: [] };
    expect(approvedBy(none, [manager, manager])).toBe(false);
    const board: DelegationAnswer = {
      source: 'rules',
      approvers: null,
      rules: [rule({ holderKind: 'board', holder: 'board-a', approvers: 1 })],
    };
    expect(approvedBy(board, [manager, manager])).toBe(false);
  });
});

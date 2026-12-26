// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Delegated authority: who may approve what, up to how much, and how many
// of them it takes. Each rule is one line of an organisation's matrix, in
// its own words. Nothing here names a job title: a rule is held by a role
// by its code, by a team the organisation makes, or by a board, so each
// organisation splits its duties as it sees fit.
//
// A rule may be tied to one of the approvals another tool asks about
// (`delegatedActions`). For an approval with no rule, the answer is the
// default: `DEFAULT_APPROVERS` approvers, whoever the asking tool allows.
// Amounts are in minor units (ADR 0041).
//
// A rule may end (`endsOn`, its last day), as most schemes are reviewed
// each year. An ended rule no longer counts: where every rule for an
// approval has ended, no one holds that authority until someone renews one,
// rather than the default taking over. Governance lists the rules ending
// within `DELEGATION_WARNING_DAYS`, or ended, so that does not come as a
// surprise.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { currencySchema } from '@pixel-scientists/domain/platform';
import { governanceMessages, says } from './messages.ts';
import { choice, dateSchema, line, paragraphs, timestampSchema, whole } from './schemas.ts';

/** The approvals other tools ask about, by the code they ask with. */
export const delegatedActions = ['award', 'payment', 'payment_details', 'variation'] as const;

export type DelegatedAction = (typeof delegatedActions)[number];

/** What each approval is, for a list to choose from. */
export const delegatedActionLabels: Readonly<Record<DelegatedAction, string>> = {
  award: 'Approving a grant award',
  payment: 'Approving a payment',
  payment_details: "Approving a change to a payee's bank details",
  variation: 'Approving a change to a grant',
};

export const holderKinds = ['role', 'team', 'board'] as const;

export type HolderKind = (typeof holderKinds)[number];

/** How many approvers an approval takes where the organisation has set no rule for it. */
export const DEFAULT_APPROVERS = 2;

export const MAX_APPROVERS = 9;

/** Days ahead that a rule ending counts as coming up. */
export const DELEGATION_WARNING_DAYS = 90;

/** The same cap as an award's amount. */
export const MAX_CEILING_MINOR = 100_000_000_000;

/** A role's code, or the id of a team or a board: whichever `holderKind` names. */
const holderSchema = z
  .string()
  .refine((value) => /^[a-z0-9][a-z0-9_-]{0,62}$/.test(value), says(governanceMessages.holder));

/** Setting or changing a rule. */
export const delegationRuleInputSchema = z.strictObject({
  duty: line(200, governanceMessages.duty),
  action: choice(delegatedActions, governanceMessages.action).nullable(),
  /** Null for any amount. */
  ceilingMinor: whole(0, MAX_CEILING_MINOR, governanceMessages.ceiling).nullable(),
  approvers: whole(1, MAX_APPROVERS, governanceMessages.approvers),
  holderKind: choice(holderKinds, governanceMessages.holderKind),
  holder: holderSchema,
  note: paragraphs(1000),
  /** The last day the rule holds; null for no end. */
  endsOn: dateSchema.nullable().default(null),
});

export type DelegationRuleInput = z.infer<typeof delegationRuleInputSchema>;

export const delegationRuleSchema = z.object({
  id: idSchema,
  duty: z.string(),
  action: z.enum(delegatedActions).nullable(),
  ceilingMinor: z.int().nullable(),
  currency: currencySchema,
  approvers: z.int(),
  holderKind: z.enum(holderKinds),
  holder: z.string(),
  /** The role's, team's or board's name as it reads now. */
  holderName: z.string(),
  note: z.string(),
  /** The last day the rule holds; null for no end. */
  endsOn: dateSchema.nullable(),
  /**
   * Days from the funder's today to `endsOn`: 0 on its last day, negative
   * once it has ended, when it no longer counts. Null for no end.
   */
  daysLeft: z.int().nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type DelegationRule = z.infer<typeof delegationRuleSchema>;

/** By duty, then by ceiling, lowest first and any amount last. */
export const delegationRuleListSchema = z.object({ rules: z.array(delegationRuleSchema) });

export type DelegationRuleList = z.infer<typeof delegationRuleListSchema>;

const named = z.object({ id: z.string(), name: z.string() });

/** Who a rule can be held by: the console's roles, and the tenant's teams and boards that are not archived. */
export const delegationHoldersSchema = z.object({
  /** With what each role may approve as the organisation has it set, so a rule nobody can act on is seen. */
  roles: z.array(named.extend({ approves: z.array(z.enum(delegatedActions)) })),
  teams: z.array(named),
  boards: z.array(named),
});

export type DelegationHolders = z.infer<typeof delegationHoldersSchema>;

export const delegationCheckQuerySchema = z.strictObject({
  action: choice(delegatedActions, governanceMessages.action),
  amountMinor: z.coerce
    .number()
    .refine(
      (value) => Number.isInteger(value) && value >= 0 && value <= MAX_CEILING_MINOR,
      says(governanceMessages.amount),
    ),
});

export type DelegationCheckQuery = z.infer<typeof delegationCheckQuerySchema>;

/**
 * Who may approve an action for an amount.
 * - `rules`: the organisation has rules for the action, and `rules` lists
 *   those that have not ended and whose ceiling covers the amount. An empty
 *   list means no one may approve it.
 * - `default`: it has none, so any `approvers` people the asking tool
 *   allows may approve it together.
 */
export const delegationAnswerSchema = z.object({
  source: z.enum(['rules', 'default']),
  approvers: z.int().nullable(),
  rules: z.array(delegationRuleSchema),
});

export type DelegationAnswer = z.infer<typeof delegationAnswerSchema>;

/** Whether a rule still holds: it has no end, or has not passed it. */
export function inForce(rule: { readonly daysLeft: number | null }): boolean {
  return rule.daysLeft === null || rule.daysLeft >= 0;
}

/** Whether a rule's ceiling covers an amount. */
export function covers(rule: { readonly ceilingMinor: number | null }, amountMinor: number) {
  return rule.ceilingMinor === null || amountMinor <= rule.ceilingMinor;
}

/** One person who approved, by what they hold. */
export interface Approver {
  readonly roles: readonly string[];
  readonly teamIds: readonly string[];
}

/**
 * Whether these approvers satisfy the answer: under the default, enough of
 * them; under rules, enough who hold one rule's role or team. A rule held
 * by a board is met by that board's recorded decision, which the asking
 * tool checks itself, so no list of people satisfies it.
 */
export function approvedBy(answer: DelegationAnswer, people: readonly Approver[]): boolean {
  if (answer.source === 'default') return people.length >= (answer.approvers ?? DEFAULT_APPROVERS);
  return answer.rules.some((rule) => {
    if (rule.holderKind === 'board') return false;
    const held = people.filter((person) =>
      (rule.holderKind === 'role' ? person.roles : person.teamIds).includes(rule.holder),
    );
    return held.length >= rule.approvers;
  });
}

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Delegated authority on an approval request (#329, ADR 0053 amendment of
// 21 December 2026). Governance keeps the organisation's rules: who may
// approve an action, up to what amount, and how many of them it takes. When
// a tool asks for an approval of a governed action, the platform asks
// Governance for the rules that cover the amount and pins the answer to the
// request, here, as ids, codes and a count. The database holds every
// decision to it (migration 0385).
//
// How the rules that cover an amount become one request's authority:
//
// - The narrowest rule a role or team holds (the lowest ceiling, then the
//   fewest approvers) sets how many people must approve.
// - Anyone who holds that rule, or another covering rule that needs no more
//   approvers than it, may be one of them. Someone senior whose own rule
//   lets them approve alone can always help with a smaller amount; someone
//   whose rule needs more people than this one cannot approve it with fewer.
// - Where only boards hold rules that cover the amount, the matter is the
//   board's: the step's own count and permission apply, and the screens say
//   whose decision it is.
// - Where the organisation has rules for the action and none covers the
//   amount, or all of them have ended, no one may approve it, so the request
//   is refused before it is made.
// - Where it has no rule for the action, the request has no authority and
//   the step's own count applies, as before.

import { z } from 'zod';

import { idSchema } from '../id.ts';

/** The actions a rule can govern, as Governance names them. */
export const governedActions = ['award', 'payment', 'payment_details', 'variation'] as const;

export type GovernedAction = (typeof governedActions)[number];

/** Most approvers a rule can ask for, and so most a request can need. */
export const MAX_REQUIRED_APPROVALS = 9;

/** What a tool says about the approval it asks for, so the rules can be asked. */
export interface Governed {
  readonly action: GovernedAction;
  /** In `currency`'s minor units. */
  readonly amountMinor: number;
  /** The organisation's base currency where left out. */
  readonly currency?: string;
}

/** One rule in force that covers the amount, as Governance answers. */
export interface CoveringRule {
  readonly id: string;
  readonly approvers: number;
  /** Null for any amount. */
  readonly ceilingMinor: number | null;
  readonly holderKind: 'role' | 'team' | 'board';
  /** A role's code, or a team's or board's id. */
  readonly holder: string;
}

/**
 * Governance's answer for an action and an amount in the base currency.
 * `default`: no rules for the action. `rules`: the rules in force that
 * cover the amount, none when no one may approve it.
 */
export type AuthorityAnswer =
  | { readonly source: 'default' }
  | { readonly source: 'rules'; readonly rules: readonly CoveringRule[] };

/** What a request keeps: the column `app.approval_request.authority`. */
export const requestAuthoritySchema = z.strictObject({
  rules: z.array(idSchema).max(50),
  /** Null when only boards hold it. */
  approvers: z.int().min(1).max(MAX_REQUIRED_APPROVALS).nullable(),
  roles: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,62}$/)).max(50),
  teams: z.array(idSchema).max(50),
  boards: z.array(idSchema).max(50),
});

export type RequestAuthority = z.infer<typeof requestAuthoritySchema>;

const byNarrowest = (a: CoveringRule, b: CoveringRule): number =>
  (a.ceilingMinor ?? Number.POSITIVE_INFINITY) - (b.ceilingMinor ?? Number.POSITIVE_INFINITY) ||
  a.approvers - b.approvers ||
  a.id.localeCompare(b.id);

const unique = (values: readonly string[]): string[] => [...new Set(values)].sort();

/**
 * The authority a request keeps, from Governance's answer: null under the
 * default, `none` when rules exist and none covers the amount.
 */
export function pinAuthority(answer: AuthorityAnswer): RequestAuthority | null | 'none' {
  if (answer.source === 'default') return null;
  if (answer.rules.length === 0) return 'none';
  const staff = answer.rules.filter((rule) => rule.holderKind !== 'board').sort(byNarrowest);
  const pinned = staff[0];
  if (pinned === undefined) {
    const boards = answer.rules.filter((rule) => rule.holderKind === 'board');
    return {
      rules: unique(boards.map((rule) => rule.id)),
      approvers: null,
      roles: [],
      teams: [],
      boards: unique(boards.map((rule) => rule.holder)),
    };
  }
  const holding = staff.filter((rule) => rule.approvers <= pinned.approvers);
  return {
    rules: unique(holding.map((rule) => rule.id)),
    approvers: pinned.approvers,
    roles: unique(holding.filter((r) => r.holderKind === 'role').map((r) => r.holder)),
    teams: unique(holding.filter((r) => r.holderKind === 'team').map((r) => r.holder)),
    boards: [],
  };
}

/** Up to `upToMinor` in the base currency, or any amount for null, `approvers` people: null where a board decides. */
export const authorityBandSchema = z.strictObject({
  upToMinor: z.int().nonnegative().nullable(),
  approvers: z.int().min(1).max(MAX_REQUIRED_APPROVALS).nullable(),
});

export type AuthorityBand = z.infer<typeof authorityBandSchema>;

/**
 * What the rules ask at each amount, smallest first, from Governance's answer
 * for nothing at all, which every rule in force covers: null under the
 * default, and none when every rule has ended. No one may approve more than
 * the last band covers.
 */
export function authorityBands(answer: AuthorityAnswer): AuthorityBand[] | null {
  if (answer.source === 'default') return null;
  const { rules } = answer;
  const size = (ceiling: number | null) => ceiling ?? Number.POSITIVE_INFINITY;
  const ceilings = [...new Set(rules.map((rule) => rule.ceilingMinor))].sort((a, b) =>
    size(a) < size(b) ? -1 : 1,
  );
  const bands: AuthorityBand[] = [];
  for (const upToMinor of ceilings) {
    const pinned = pinAuthority({
      source: 'rules',
      rules: rules.filter((rule) => size(rule.ceilingMinor) >= size(upToMinor)),
    });
    const approvers = pinned === null || pinned === 'none' ? null : pinned.approvers;
    if (bands.at(-1)?.approvers === approvers) bands.pop();
    bands.push({ upToMinor, approvers });
  }
  return bands;
}

/** What a member holds, for `holdsAuthority`. */
export interface Holdings {
  readonly roles: readonly string[];
  readonly teamIds: readonly string[];
}

/**
 * Whether a member may decide a request with this authority: always under
 * none or a board's, otherwise when they hold one of its roles or are in
 * one of its teams. The database checks the same (migration 0385).
 */
export function holdsAuthority(authority: RequestAuthority | null, member: Holdings): boolean {
  if (authority === null || authority.approvers === null) return true;
  return (
    authority.roles.some((role) => member.roles.includes(role)) ||
    authority.teams.some((team) => member.teamIds.includes(team))
  );
}

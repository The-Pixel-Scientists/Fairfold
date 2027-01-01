// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a raise to an award would go past (#1074): its round's largest award,
// the round's budget, and the reader's own authority to approve an award of
// that size, where the delegated authority has rules for awards and none for
// variations. A funder may mean to go over the first two, so whoever approves
// the variation is told of them and no more. Only an administrator approves
// past their own authority (raiseNeedsAdministrator).

import type { Variation } from '../../contracts/index.ts';
import type { AwardWorkflow } from '../decisions/context.ts';
import { variedAwards } from '../export/awards.ts';
import type { Tx } from '../programme/tables.ts';

type LimitTables = {
  'grants.application': { id: string; round_id: string; status: string };
  'grants.round': {
    id: string;
    award_max_minor: string;
    budget_minor: string;
    currency: string;
  };
  'grants.decision': { application_id: string; outcome: string; amount_minor: string | null };
};

/** What every award of the round comes to as it stands now, but for one application's. */
async function awardedToOthers(tx: Tx, roundId: string, applicationId: string): Promise<number> {
  const rows = await tx
    .$extendTables<LimitTables>()
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .select(['d.application_id', 'd.amount_minor'])
    .where('a.round_id', '=', roundId)
    .where('a.id', '<>', applicationId)
    .where('a.status', '<>', 'withdrawn')
    .where('d.outcome', '=', 'accepted')
    .execute();
  const varied = await variedAwards(
    tx,
    rows.map((row) => row.application_id),
  );
  return rows.reduce(
    (sum, row) =>
      sum + Number(varied.get(row.application_id)?.amountMinor ?? row.amount_minor ?? 0),
    0,
  );
}

/** The limits an award of `awardMinor` would go past, or undefined where it goes past none. */
export async function limitsPassed(
  tx: Tx,
  context: {
    readonly membership: { readonly id: string };
    readonly workflow: Pick<AwardWorkflow, 'authority' | 'holds'>;
  },
  applicationId: string,
  awardMinor: number,
): Promise<Variation['past']> {
  const round = await tx
    .$extendTables<LimitTables>()
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select(['r.id', 'r.award_max_minor', 'r.budget_minor', 'r.currency'])
    .where('a.id', '=', applicationId)
    .executeTakeFirstOrThrow();
  const maximumMinor = Number(round.award_max_minor);
  const budgetMinor = Number(round.budget_minor);
  const awardedMinor = (await awardedToOthers(tx, round.id, applicationId)) + awardMinor;
  const past = {
    maximumMinor: awardMinor > maximumMinor ? maximumMinor : null,
    budget: awardedMinor > budgetMinor ? { budgetMinor, awardedMinor } : null,
    authority: await isPastAuthority(context, awardMinor, round.currency),
  };
  return past.maximumMinor === null && past.budget === null && !past.authority ? undefined : past;
}

/**
 * Whether a raise to `awardMinor` is more than the member may approve: past
 * their own authority, and they are not an administrator, whose role lets them
 * go beyond it.
 */
export const raiseNeedsAdministrator = async (
  context: {
    readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
    readonly workflow: Pick<AwardWorkflow, 'authority' | 'holds'>;
  },
  awardMinor: number,
  currency: string,
): Promise<boolean> =>
  !context.membership.permissions.has('grants.variations.exceed') &&
  (await isPastAuthority(context, awardMinor, currency));

/** Whether awards have rules, variations none, and the reader could not approve an award this size alone. */
async function isPastAuthority(
  { membership, workflow }: Parameters<typeof limitsPassed>[1],
  amountMinor: number,
  currency: string,
): Promise<boolean> {
  const governed = { amountMinor, currency };
  // Its own rules, where it has some, already say who may approve it.
  if ((await workflow.authority({ action: 'variation', ...governed })) !== null) return false;
  const answer = await workflow.authority({ action: 'award', ...governed });
  if (answer === null) return false;
  if (answer === 'none' || answer.approvers === null) return true;
  return answer.approvers > 1 || !(await workflow.holds(membership.id, answer));
}

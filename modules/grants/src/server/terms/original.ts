// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What was first agreed on a grant (ADR 0098, migration 0490). It is kept
// once, with the application locked, before the first change that would
// overwrite it: when the grantee accepts the agreement or, with no
// agreement, when the first payment is sent to Payments or recorded as
// paid, the first variation is applied or the award is closed.
//
// A grant that was under way before Fairfold kept this has no row. What can
// be known of its first terms is worked out here from what cannot have
// changed since, and everything else is null, which reads as not recorded.
// Nothing is ever guessed. The next change to such a grant writes the row.

import type { OriginalReason } from '../../contracts/index.ts';
import type { GrantsContext } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { termsDb, type OriginalBudgetLine, type OriginalPayment } from './tables.ts';

export interface OriginalTerms {
  readonly fixedAt: Date;
  readonly because: OriginalReason;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  /** Whether the dates were entered by hand afterwards, and so may be corrected. */
  readonly datesByHand: boolean;
  /** The schedule, or null where it is not known. */
  readonly payments: readonly OriginalPayment[] | null;
  /** The budget, or null where it is not known. */
  readonly budget: readonly OriginalBudgetLine[] | null;
}

async function paymentsNow(tx: Tx, applicationId: string): Promise<OriginalPayment[]> {
  const rows = await termsDb(tx)
    .selectFrom('grants.payment')
    .select((eb) => ['id', eb.cast<string>('due_on', 'text').as('due_on'), 'amount_minor'])
    .where('application_id', '=', applicationId)
    .orderBy('position')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    dueOn: row.due_on,
    amountMinor: Number(row.amount_minor),
  }));
}

async function budgetNow(tx: Tx, applicationId: string) {
  const rows = await termsDb(tx)
    .selectFrom('grants.budget_line')
    .select(['category', 'year', 'quarter', 'planned_minor', 'contracted_minor', 'created_at'])
    .where('application_id', '=', applicationId)
    .orderBy('position')
    .execute();
  return {
    lines: rows.map((row): OriginalBudgetLine => ({
      category: row.category,
      year: row.year,
      quarter: row.quarter,
      amountMinor: Number(row.contracted_minor ?? row.planned_minor),
    })),
    /** When the last of them was written; a budget is replaced whole, so none is older than its save. */
    savedAt: rows.reduce<Date | null>(
      (latest, row) => (latest === null || row.created_at > latest ? row.created_at : latest),
      null,
    ),
  };
}

async function stored(tx: Tx, applicationId: string): Promise<OriginalTerms | null> {
  const row = await termsDb(tx)
    .selectFrom('grants.original_terms')
    .select((eb) => [
      'because',
      'fixed_at',
      eb.cast<string | null>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      'dates_entered_by',
      'payments',
      'budget',
    ])
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        fixedAt: row.fixed_at,
        because: row.because,
        startsOn: row.starts_on,
        endsOn: row.ends_on,
        datesByHand: row.dates_entered_by !== null,
        payments: row.payments,
        budget: row.budget,
      };
}

/** Whether money has moved, or an approved change or a close has happened, on a grant. */
async function underWay(tx: Tx, applicationId: string): Promise<boolean> {
  const db = termsDb(tx);
  const found = await Promise.all([
    db
      .selectFrom('grants.payment')
      .select('id')
      .where('application_id', '=', applicationId)
      .where((eb) => eb.or([eb('paid_on', 'is not', null), eb('requested_at', 'is not', null)]))
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('grants.variation')
      .select('kind')
      .where('application_id', '=', applicationId)
      .where('status', '=', 'applied')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('grants.closeout')
      .select('application_id')
      .where('application_id', '=', applicationId)
      .executeTakeFirst(),
    db
      .selectFrom('grants.history_payment')
      .select('application_id')
      .where('application_id', '=', applicationId)
      .limit(1)
      .executeTakeFirst(),
  ]);
  return found.some((row) => row !== undefined);
}

/** The first terms of a grant that was under way before they were kept, or null while they still change freely. */
async function inferred(tx: Tx, applicationId: string): Promise<OriginalTerms | null> {
  const db = termsDb(tx);
  const agreement = await db
    .selectFrom('grants.agreement')
    .select('accepted_at')
    .where('application_id', '=', applicationId)
    .where('state', '=', 'accepted')
    .executeTakeFirst();
  const acceptedAt = agreement?.accepted_at ?? null;
  if (acceptedAt !== null) {
    // Once it is accepted, a schedule changes only through a variation.
    const varied = await db
      .selectFrom('grants.variation')
      .select('kind')
      .where('application_id', '=', applicationId)
      .where('status', '=', 'applied')
      .where('settled_at', '>=', acceptedAt)
      .limit(1)
      .executeTakeFirst();
    const budget = await budgetNow(tx, applicationId);
    return {
      fixedAt: acceptedAt,
      because: 'agreement',
      startsOn: null,
      endsOn: null,
      datesByHand: false,
      payments: varied === undefined ? await paymentsNow(tx, applicationId) : null,
      budget: budget.savedAt !== null && budget.savedAt <= acceptedAt ? budget.lines : null,
    };
  }
  if (!(await underWay(tx, applicationId))) return null;
  const decision = await db
    .selectFrom('grants.decision')
    .select(['recorded_at', 'released_at'])
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  if (decision === undefined) return null;
  return {
    fixedAt: decision.released_at ?? decision.recorded_at,
    because: 'earlier',
    startsOn: null,
    endsOn: null,
    datesByHand: false,
    payments: null,
    budget: null,
  };
}

/** What was first agreed on a grant, or null while nothing has made it final. */
export async function originalTerms(tx: Tx, applicationId: string): Promise<OriginalTerms | null> {
  return (await stored(tx, applicationId)) ?? (await inferred(tx, applicationId));
}

/**
 * Keeps the grant's terms as they stand now as the ones first agreed, unless
 * they are kept already. Called with the application locked, before the
 * change that `because` names. With null it only writes down what is known
 * of a grant already under way, before something else overwrites it. An
 * acceptance agrees the terms as they stand, whatever came before it, and
 * so does a schedule saved with its first payment made: `asTheyStand`.
 */
export async function keepOriginal(
  tx: Tx,
  context: Pick<GrantsContext, 'audit'>,
  applicationId: string,
  because: Exclude<OriginalReason, 'earlier'> | null,
  { asTheyStand = false }: { readonly asTheyStand?: boolean } = {},
): Promise<void> {
  if ((await stored(tx, applicationId)) !== null) return;
  const db = termsDb(tx);
  let terms = asTheyStand ? null : await inferred(tx, applicationId);
  if (terms === null) {
    if (because === null) return;
    const dates = await db
      .selectFrom('grants.grant_dates')
      .select((eb) => [
        eb.cast<string | null>('starts_on', 'text').as('starts_on'),
        eb.cast<string | null>('ends_on', 'text').as('ends_on'),
      ])
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    terms = {
      fixedAt: await now(tx),
      because,
      startsOn: dates?.starts_on ?? null,
      endsOn: dates?.ends_on ?? null,
      datesByHand: false,
      payments: await paymentsNow(tx, applicationId),
      budget: (await budgetNow(tx, applicationId)).lines,
    };
  }
  const { fixedAt, startsOn, endsOn, payments, budget, because: reason } = terms;
  await db
    .insertInto('grants.original_terms')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: applicationId,
      because: reason,
      fixed_at: fixedAt,
      starts_on: startsOn,
      ends_on: endsOn,
      dates_entered_by: null,
      payments: payments === null ? null : JSON.stringify(payments),
      budget: budget === null ? null : JSON.stringify(budget),
    }))
    .execute();
  await context.audit.record({
    action: 'grants.application.original_terms_kept',
    entityId: applicationId,
    changes: { 'grants.original_terms.because': { after: reason } },
  });
}

/** The transaction's time, which an acceptance made in it carries too. */
async function now(tx: Tx): Promise<Date> {
  const row = await tx
    .selectNoFrom((eb) => eb.fn<Date>('now', []).as('now'))
    .executeTakeFirstOrThrow();
  return row.now;
}

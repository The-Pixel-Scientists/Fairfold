// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Why there was no award, and what the applicant is told (ADR 0115): the
// organisation's own list of reasons, the reasons and feedback on a
// decision, and what the reasons add up to. A tenant that has saved no list
// has what ships. The feedback's words go to nothing but the decision's own
// row: an audit entry says that a decision changed, and never what was
// written.

import {
  savedDecisionReasonsSchema,
  shippedDecisionReasons,
  type DecisionInput,
  type DecisionReason,
  type DecisionReasonsInput,
  type Outcome,
  type ReasonFigures,
  type SavedDecisionReasons,
} from '../../contracts/index.ts';
import type { Args } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { DecisionDependencies } from './context.ts';
import { decisionsDb } from './tables.ts';

const inUse = (label: string) =>
  `Decisions already give “${label}”, so it stays on the list. Switch it off to stop offering it.`;

/** How many decisions give each reason, by its key. */
async function givenCounts(tx: Tx): Promise<ReadonlyMap<string, number>> {
  const rows = await decisionsDb(tx)
    .selectFrom('grants.decision_feedback')
    .select((eb) => [
      eb.fn<string>('unnest', ['reasons']).as('reason'),
      eb.fn.countAll<string>().as('given'),
    ])
    .groupBy('reason')
    .execute();
  return new Map(rows.map(({ reason, given }) => [reason, Number(given)]));
}

/**
 * Holds the list until this commits: shared by everyone recording a decision,
 * and alone by whoever changes it, so no reason goes while one is given.
 */
export async function holdReasons(tx: Tx, how: 'shared' | 'alone'): Promise<void> {
  const lock = how === 'alone' ? 'pg_advisory_xact_lock' : 'pg_advisory_xact_lock_shared';
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn(lock, [
          eb.fn<string>('hashtextextended', [
            eb(
              eb.val('grants.reasons:'),
              '||',
              eb.cast<string>(eb.fn('app.current_tenant_id', []), 'text'),
            ),
            eb.lit(0),
          ]),
        ])
        .as('held'),
    )
    .execute();
}

/** The organisation's list, in its order, or what ships. */
export async function readReasons(
  tx: Tx,
): Promise<{ reasons: readonly DecisionReason[]; updatedAt: string | null }> {
  const row = await decisionsDb(tx)
    .selectFrom('grants.decision_reason_setting')
    .select(['reasons', 'updated_at'])
    .executeTakeFirst();
  return row === undefined
    ? { reasons: shippedDecisionReasons, updatedAt: null }
    : { reasons: row.reasons, updatedAt: row.updated_at.toISOString() };
}

/** The names a list gives to reasons kept by their keys. */
export function namesOf(list: readonly DecisionReason[]): (keys: readonly string[]) => string[] {
  const labels = new Map(list.map(({ key, label }) => [key, label]));
  return (keys) => keys.map((key) => labels.get(key) ?? key);
}

async function savedReasons(tx: Tx): Promise<SavedDecisionReasons> {
  const { reasons, updatedAt } = await readReasons(tx);
  const given = await givenCounts(tx);
  return savedDecisionReasonsSchema.parse({
    reasons: reasons.map((reason) => ({ ...reason, given: given.get(reason.key) ?? 0 })),
    updatedAt,
  });
}

/** What a decision says of itself beside its outcome. */
export interface Said {
  readonly reasons: readonly string[];
  readonly feedback: string;
  /** When it was last changed, once anything has been said. */
  readonly changedAt?: Date;
  /** When the feedback last changed since the release, if it has. */
  readonly correctedAt?: Date | undefined;
}

export const nothingSaid: Said = { reasons: [], feedback: '' };

/** What each of these decisions says, for those that say anything. */
export async function saidOf(
  tx: Tx,
  decisionIds: readonly string[],
): Promise<ReadonlyMap<string, Said>> {
  if (decisionIds.length === 0) return new Map();
  const rows = await decisionsDb(tx)
    .selectFrom('grants.decision_feedback as f')
    .select((eb) => [
      'f.decision_id',
      'f.reasons',
      'f.feedback',
      'f.updated_at',
      eb
        .selectFrom('grants.feedback_correction as c')
        .select(({ fn }) => fn.max('c.corrected_at').as('at'))
        .whereRef('c.decision_id', '=', 'f.decision_id')
        .as('corrected_at'),
    ])
    .where('f.decision_id', 'in', decisionIds)
    .execute();
  return new Map(
    rows.map((row) => [
      row.decision_id,
      {
        reasons: row.reasons,
        feedback: row.feedback,
        changedAt: row.updated_at,
        correctedAt: row.corrected_at ?? undefined,
      },
    ]),
  );
}

/**
 * What a decision will say. A part left out stays as it was, except that an
 * award gives no reasons, and feedback written for one outcome never goes
 * out with another: it is kept only when it is sent again.
 */
export const sayNext = (
  decision: DecisionInput,
  before: Said,
  outcomeBefore: Outcome | undefined,
): Said => ({
  reasons: decision.outcome === 'accepted' ? [] : (decision.reasons ?? before.reasons),
  feedback: decision.feedback ?? (decision.outcome === outcomeBefore ? before.feedback : ''),
});

export const saysTheSame = (a: Said, b: Said) =>
  a.feedback === b.feedback &&
  a.reasons.length === b.reasons.length &&
  a.reasons.every((reason) => b.reasons.includes(reason));

export async function writeSaid(
  tx: Tx,
  decisionId: string,
  { reasons, feedback }: Said,
  actor: string,
): Promise<void> {
  const values = { reasons: [...reasons], feedback, updated_by: actor };
  await decisionsDb(tx)
    .insertInto('grants.decision_feedback')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      decision_id: decisionId,
      created_by: actor,
      ...values,
    }))
    .onConflict((conflict) => conflict.columns(['tenant_id', 'decision_id']).doUpdateSet(values))
    .execute();
}

/**
 * What was going to be said is taken out once the application is withdrawn:
 * it would never be released, and staff could no longer change it.
 */
export async function forgetSaid(tx: Tx, applicationId: string, actor: string): Promise<void> {
  await decisionsDb(tx)
    .updateTable('grants.decision_feedback')
    .set({ reasons: [], feedback: '', updated_by: actor })
    .where('decision_id', 'in', (eb) =>
      eb
        .selectFrom('grants.decision')
        .select('id')
        .where('application_id', '=', applicationId)
        .where('released_at', 'is', null),
    )
    .execute();
}

export function reasonHandlers(deps: Pick<DecisionDependencies, 'refuse' | 'notFound'>) {
  const getDecisionReasons = ({ tx }: Args<unknown>): Promise<SavedDecisionReasons> =>
    savedReasons(tx);

  async function setDecisionReasons({
    tx,
    context,
    input,
  }: Args<{ body: DecisionReasonsInput }>): Promise<SavedDecisionReasons> {
    await holdReasons(tx, 'alone');
    const before = await savedReasons(tx);
    const kept = new Set(input.body.reasons.map(({ key }) => key));
    const lost = before.reasons.find(({ key, given }) => given > 0 && !kept.has(key));
    if (lost !== undefined) throw deps.refuse(409, inUse(lost.label));
    const values = {
      reasons: JSON.stringify(input.body.reasons),
      updated_by: context.membership.id,
    };
    const { id } = await decisionsDb(tx)
      .insertInto('grants.decision_reason_setting')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    const after = await savedReasons(tx);
    const shown = ({ reasons }: SavedDecisionReasons) =>
      reasons.map(({ label, used }) => `${label}${used ? '' : ' (not used)'}`);
    await context.audit.record({
      action: 'grants.decision_reason_setting.changed',
      entityId: id,
      changes: {
        'grants.decision_reason_setting.reasons': { before: shown(before), after: shown(after) },
      },
    });
    return after;
  }

  async function getReasonFigures({
    tx,
    input,
  }: Args<{
    query: { programmeId?: string | undefined; roundId?: string | undefined };
  }>): Promise<ReasonFigures> {
    const { programmeId, roundId } = input.query;
    let query = decisionsDb(tx)
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .leftJoin('grants.decision_feedback as f', 'f.decision_id', 'd.id')
      .select((eb) => [
        'd.outcome',
        'f.reasons',
        // How long it is, so that its words are not read here.
        eb.fn<number | null>('length', ['f.feedback']).as('told'),
      ])
      .where('d.outcome', '<>', 'accepted')
      .where('a.status', '=', 'submitted');
    if (programmeId !== undefined) query = query.where('r.programme_id', '=', programmeId);
    if (roundId !== undefined) query = query.where('r.id', '=', roundId);
    const decisions = await query.execute();

    const { reasons } = await readReasons(tx);
    const labels = new Map(reasons.map(({ key, label }) => [key, label]));
    const counts = new Map<string, { declined: number; waitlisted: number }>();
    for (const { outcome, reasons: given } of decisions) {
      if (outcome === 'accepted') continue;
      for (const key of given ?? []) {
        const count = counts.get(key) ?? { declined: 0, waitlisted: 0 };
        count[outcome]++;
        counts.set(key, count);
      }
    }
    const order = new Map(reasons.map(({ key }, index) => [key, index]));
    return {
      decided: decisions.length,
      withoutReason: decisions.filter(({ reasons: given }) => (given ?? []).length === 0).length,
      withFeedback: decisions.filter(({ told }) => (told ?? 0) > 0).length,
      reasons: [...counts]
        .map(([key, count]) => ({ key, label: labels.get(key) ?? key, ...count }))
        .sort(
          (a, b) =>
            b.declined + b.waitlisted - (a.declined + a.waitlisted) ||
            (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0),
        ),
    };
  }

  return { getDecisionReasons, setDecisionReasons, getReasonFigures };
}

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Deleting what is held about a candidate once the organisation's time is
// up (migration 0427, ADR 0077). Each morning the worker's scan finds who is
// due and clears them through people.clear_candidate(), which checks the
// time itself: no one, the worker included, can clear a candidate early. An
// application nobody has settled has not ended, so it is never due; the
// overview counts those for someone to settle. Someone under a legal hold
// waits until it is lifted (ADR 0070).

import type { ErasureHold } from '@pixel-scientists/domain/platform/subject-access';

import { peopleDb, type Tx } from './context.ts';
import { readRules } from './settings.ts';

const pad = (value: number): string => String(value).padStart(2, '0');

/** The day some months after another, on the last day of a shorter month, as the database counts them. */
export function clearingDay(ended: string, months: number): string {
  const [year = 0, month = 1, day = 1] = ended.split('-').map(Number);
  const at = year * 12 + (month - 1) + months;
  const [toYear, toMonth] = [Math.floor(at / 12), (at % 12) + 1];
  const last = new Date(Date.UTC(toYear, toMonth, 0)).getUTCDate();
  return `${String(toYear)}-${pad(toMonth)}-${pad(Math.min(day, last))}`;
}

/** Candidates cleared in one run, so one job never holds a tenant's rows for long. */
const BATCH = 500;

export async function clearCandidate(tx: Tx, candidateId: string): Promise<boolean> {
  const { cleared } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('people.clear_candidate', [eb.cast<string>(eb.val(candidateId), 'uuid')])
        .as('cleared'),
    )
    .executeTakeFirstOrThrow();
  return cleared;
}

/**
 * The worker's scan in one tenant. `record` audits each one in the same
 * transaction, and `held` says whether a legal hold keeps what there is on
 * a person. The rest of a long list waits for the next run.
 */
export async function clearDueCandidates(
  tx: Tx,
  record: (tx: Tx, candidateId: string) => Promise<void>,
  held: ErasureHold<Tx>,
): Promise<number> {
  const rules = await readRules(tx);
  if (rules === null) return 0;
  const due = await peopleDb(tx)
    .selectFrom('people.candidate as c')
    .innerJoin('people.stage as s', 's.id', 'c.stage_id')
    .select(['c.id', 'c.person_id'])
    .where('c.cleared_at', 'is', null)
    .where((eb) =>
      eb(
        'c.ended_at',
        '<=',
        eb.fn<Date>('date_subtract', [
          eb.fn<Date>('now', []),
          eb.fn<string>('make_interval', [
            eb.cast<number>(eb.val(0), 'integer'),
            eb
              .case()
              .when('s.kind', '=', 'hired')
              .then(eb.cast<number>(eb.val(rules.keep_hired_months), 'integer'))
              .else(eb.cast<number>(eb.val(rules.keep_months), 'integer'))
              .end(),
          ]),
        ]),
      ),
    )
    .orderBy('c.ended_at')
    .orderBy('c.id')
    .limit(BATCH)
    .execute();
  let cleared = 0;
  for (const { id, person_id: personId } of due) {
    if (personId !== null && (await held(tx, [personId]))) continue;
    if (!(await clearCandidate(tx, id))) continue;
    await record(tx, id);
    cleared += 1;
  }
  return cleared;
}

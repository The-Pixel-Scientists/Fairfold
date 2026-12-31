// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether a draft can be submitted as its round stands now, and why not, in
// words. Submitting refuses with them, and the applicant's own page says them
// first (#1171, #1172). A round's rules are asked again here because they can
// change after an application is started: its programme can close, its opening
// time can move, an invitation can be withdrawn, and the applicant can be
// declined in another round that asks for a wait.

import { funderFormats } from '@pixel-scientists/db';
import { formatDay, momentWords } from '@pixel-scientists/domain/platform';

import type { SubmissionRoute } from '../../contracts/index.ts';
import { entryRefusals } from '../../contracts/index.ts';
import { invitedOf, waitUntil } from '../programme/entry.ts';
import type { Tx } from '../programme/tables.ts';
import { closingTime } from './closing.ts';
import type { LockedApplication } from './lock.ts';
import { applicationsDb } from './tables.ts';

type Draft = Pick<LockedApplication, 'id' | 'roundId' | 'organisationId'>;

/**
 * Whether the round is taking applications (its programme is open and its
 * opening time has passed), when the application closes and whether the
 * database's clock is past it (closing.ts), and the round's late policy.
 */
export async function closing(tx: Tx, application: Draft) {
  const round = await applicationsDb(tx)
    .selectFrom('grants.round as r')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select((eb) => [
      'r.programme_id',
      'r.timezone',
      'r.late_policy',
      'r.opens_at',
      eb('p.status', '=', 'open').as('programme_open'),
      eb
        .and([eb('p.status', '=', 'open'), eb('r.opens_at', '<=', eb.fn<Date>('now', []))])
        .as('taking'),
    ])
    .where('r.id', '=', application.roundId)
    .executeTakeFirstOrThrow();
  const { closesAt, closed } = await closingTime(tx, {
    roundId: application.roundId,
    organisationId: application.organisationId,
    applicationId: application.id,
  });
  return { ...round, closes_at: closesAt, closed };
}

type Closing = Awaited<ReturnType<typeof closing>>;

/** "3 November 2026 at 5pm", on the wall clock of the round's zone. */
async function momentIn(tx: Tx, at: Date, zone: string): Promise<string> {
  const { day, time } = momentWords(at, zone, await funderFormats(tx));
  return `${day} at ${time}`;
}

/** Why the round takes nothing at all now, or null when it does. */
export async function notTaking(tx: Tx, round: Closing): Promise<string | null> {
  if (round.taking) return null;
  return round.programme_open
    ? `This round now opens on ${await momentIn(tx, round.opens_at, round.timezone)}. The application can be submitted from then.`
    : 'This round is no longer taking applications, so this one cannot be submitted.';
}

/**
 * Why the draft cannot be submitted, or null when it can. Staff who submit on
 * the alternative route were not held to the invitation or the wait when they
 * started it, so they are not held to them here.
 */
export async function whyStopped(
  tx: Tx,
  application: Draft,
  round: Closing,
  route: SubmissionRoute,
): Promise<string | null> {
  const shut = await notTaking(tx, round);
  if (shut !== null) return shut;
  if (round.closed && round.late_policy === 'refuse') {
    return `This round closed on ${await momentIn(tx, round.closes_at, round.timezone)}.`;
  }
  if (route !== 'portal') return null;
  const { roundId, organisationId } = application;
  if (
    organisationId !== null &&
    !(await invitedOf(tx, roundId, [organisationId])).has(organisationId)
  ) {
    return entryRefusals.uninvited;
  }
  const { applicant_person_id: personId } = await applicationsDb(tx)
    .selectFrom('grants.application')
    .select('applicant_person_id')
    .where('id', '=', application.id)
    .executeTakeFirstOrThrow();
  const until = await waitUntil(tx, roundId, organisationId ?? personId);
  if (until === null) return null;
  return entryRefusals.tooSoon(formatDay(until, undefined, await funderFormats(tx)));
}

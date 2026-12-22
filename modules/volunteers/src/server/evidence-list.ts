// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References, checks and training across everyone who has not left: what was
// asked for, what lapses soon, what has lapsed, what is good, and what a
// role someone is active in asks for that nobody has recorded at all. One
// that a later one has taken the place of is left out.

import { funderToday } from '@pixel-scientists/db';
import { addDays } from '@pixel-scientists/domain/platform';

import type { EvidenceEntry, EvidencePage, EvidenceQuery } from '../contracts/index.ts';
import {
  PAGE,
  encodeCursor,
  helpers,
  volunteersDb,
  type After,
  type Args,
  type Tx,
  type VolunteersDependencies,
} from './context.ts';
import { stateOf } from './readiness.ts';
import { readRules } from './settings.ts';

type State = NonNullable<EvidenceQuery['state']>;

/** After every day a row can lapse on, for one that never does. */
const NEVER = '9999-12-31';

export interface EvidenceDays {
  readonly today: string;
  readonly soon: string;
}

/** Current evidence of people who have not left, with its requirement. */
export const currentEvidence = (tx: Tx) =>
  volunteersDb(tx)
    .selectFrom('volunteers.evidence as e')
    .innerJoin('volunteers.volunteer as v', 'v.id', 'e.volunteer_id')
    .innerJoin('volunteers.requirement as q', 'q.id', 'e.requirement_id')
    .where('v.left_on', 'is', null)
    .where('q.archived_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('e.status', '=', 'asked'),
        eb.and([
          eb('e.status', '=', 'seen'),
          eb(
            eb
              .selectFrom('volunteers.evidence as later')
              .select((inner) => inner.fn.countAll<number>().as('n'))
              .whereRef('later.volunteer_id', '=', 'e.volunteer_id')
              .whereRef('later.requirement_id', '=', 'e.requirement_id')
              .where('later.status', '=', 'seen')
              .whereRef('later.seen_on', '>', 'e.seen_on'),
            '<',
            eb.ref('q.quantity'),
          ),
        ]),
      ]),
    );

/** What someone active in a role has never shown enough of: one row for each person and requirement. */
const missingPairs = (tx: Tx, requirement?: string) =>
  volunteersDb(tx)
    .selectFrom('volunteers.involvement as i')
    .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
    .innerJoin('volunteers.volunteer as v', 'v.id', 'i.volunteer_id')
    .innerJoin('volunteers.role_requirement as link', 'link.role_id', 'i.role_id')
    .innerJoin('volunteers.requirement as q', 'q.id', 'link.requirement_id')
    .where('i.ended_on', 'is', null)
    .where('s.kind', '=', 'active')
    .where('q.archived_at', 'is', null)
    .$if(requirement !== undefined, (query) => query.where('q.id', '=', requirement ?? ''))
    .where((eb) =>
      eb(
        eb
          .selectFrom('volunteers.evidence as e')
          .select((inner) => inner.fn.countAll<number>().as('n'))
          .whereRef('e.volunteer_id', '=', 'i.volunteer_id')
          .whereRef('e.requirement_id', '=', 'q.id')
          .where('e.status', 'in', ['seen', 'asked']),
        '<',
        eb.ref('q.quantity'),
      ),
    )
    .select(['i.volunteer_id', 'v.person_id', 'q.id as requirement_id', 'q.name', 'q.kind'])
    .groupBy(['i.volunteer_id', 'v.person_id', 'q.id', 'q.name', 'q.kind']);

export async function evidenceDays(tx: Tx, now: Date): Promise<EvidenceDays> {
  const today = await funderToday(tx, now);
  return { today, soon: addDays(today, (await readRules(tx))?.remind_days ?? 30) };
}

/** How many are in each state, for one requirement or all of them. */
export async function evidenceCounts(
  tx: Tx,
  days: EvidenceDays,
  requirement?: string,
): Promise<EvidencePage['counts']> {
  const row = await currentEvidence(tx)
    .$if(requirement !== undefined, (query) => query.where('q.id', '=', requirement ?? ''))
    .select((eb) => {
      const n = eb.fn.countAll<string>();
      return [
        n.filterWhere('e.status', '=', 'asked').as('asked'),
        n
          .filterWhere('e.status', '=', 'seen')
          .filterWhere('e.expires_on', '<', days.today)
          .as('lapsed'),
        n
          .filterWhere('e.status', '=', 'seen')
          .filterWhere('e.expires_on', '>=', days.today)
          .filterWhere('e.expires_on', '<=', days.soon)
          .as('soon'),
        n.filterWhere('e.status', '=', 'seen').as('seen'),
      ];
    })
    .executeTakeFirstOrThrow();
  const { n: missing } = await volunteersDb(tx)
    .selectFrom(missingPairs(tx, requirement).as('pairs'))
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .executeTakeFirstOrThrow();
  const lapsed = Number(row.lapsed);
  const soon = Number(row.soon);
  return {
    asked: Number(row.asked),
    soon,
    lapsed,
    good: Number(row.seen) - lapsed - soon,
    missing: Number(missing),
  };
}

export function evidenceListing(deps: VolunteersDependencies) {
  const { place, now, personOf } = helpers(deps);

  async function named(
    tx: Tx,
    rows: readonly (Omit<EvidenceEntry, 'person'> & { personId: string })[],
  ): Promise<EvidenceEntry[]> {
    const names = await deps.people(
      tx,
      rows.map((row) => row.personId),
    );
    return rows.map(({ personId, ...row }) => ({ ...row, person: personOf(names, personId) }));
  }

  async function missingPage(tx: Tx, requirement: string | undefined, after: After | null) {
    let query = missingPairs(tx, requirement);
    const { n } = await volunteersDb(tx)
      .selectFrom(query.as('pairs'))
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    if (after !== null) {
      query = query.where((eb) =>
        eb.or([
          eb('i.volunteer_id', '>', after.at),
          eb.and([eb('i.volunteer_id', '=', after.at), eb('q.id', '>', after.id)]),
        ]),
      );
    }
    const rows = await query
      .orderBy('i.volunteer_id')
      .orderBy('q.id')
      .limit(PAGE + 1)
      .execute();
    const page = rows.slice(0, PAGE);
    const last = page.at(-1);
    return {
      total: Number(n),
      items: await named(
        tx,
        page.map((row) => ({
          id: null,
          volunteerId: row.volunteer_id,
          personId: row.person_id,
          requirement: {
            id: row.requirement_id,
            name: row.name,
            kind: row.kind as EvidenceEntry['requirement']['kind'],
          },
          state: 'missing' as const,
          level: '',
          seenOn: null,
          expiresOn: null,
        })),
      ),
      nextCursor:
        rows.length > PAGE && last !== undefined
          ? encodeCursor({ at: last.volunteer_id, id: last.requirement_id })
          : null,
    };
  }

  /** A page of evidence in one state, what lapses first at the top. */
  async function page(
    tx: Tx,
    days: EvidenceDays,
    state: Exclude<State, 'missing'> | undefined,
    requirement: string | undefined,
    after: After | null,
    limit: number,
  ) {
    let query = currentEvidence(tx);
    if (requirement !== undefined) query = query.where('q.id', '=', requirement);
    if (state === 'asked') query = query.where('e.status', '=', 'asked');
    else if (state !== undefined) query = query.where('e.status', '=', 'seen');
    if (state === 'lapsed') query = query.where('e.expires_on', '<', days.today);
    if (state === 'soon') {
      query = query.where('e.expires_on', '>=', days.today).where('e.expires_on', '<=', days.soon);
    }
    if (state === 'good') {
      query = query.where((eb) =>
        eb.or([eb('e.expires_on', 'is', null), eb('e.expires_on', '>', days.soon)]),
      );
    }
    const { n } = await query
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    const rows = await query
      .select((eb) => [
        'e.id',
        'e.volunteer_id',
        'v.person_id',
        'e.requirement_id',
        'q.name',
        'q.kind',
        'e.status',
        'e.level',
        eb.cast<string | null>('e.seen_on', 'text').as('seen_on'),
        eb.cast<string | null>('e.expires_on', 'text').as('expires_on'),
      ])
      .$if(after !== null, (rest) =>
        rest.where((eb) => {
          const lapses = eb.fn.coalesce('e.expires_on', eb.cast<string>(eb.val(NEVER), 'date'));
          return eb.or([
            eb(lapses, '>', after?.at ?? NEVER),
            eb.and([eb(lapses, '=', after?.at ?? NEVER), eb('e.id', '>', after?.id ?? '')]),
          ]);
        }),
      )
      .orderBy((eb) => eb.fn.coalesce('e.expires_on', eb.cast<string>(eb.val(NEVER), 'date')))
      .orderBy('e.id')
      .limit(limit + 1)
      .execute();
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      total: Number(n),
      items: await named(
        tx,
        shown.map((row) => ({
          id: row.id,
          volunteerId: row.volunteer_id,
          personId: row.person_id,
          requirement: {
            id: row.requirement_id,
            name: row.name,
            kind: row.kind as EvidenceEntry['requirement']['kind'],
          },
          state:
            row.expires_on !== null && row.expires_on >= days.today && row.expires_on <= days.soon
              ? ('soon' as const)
              : stateOf(row, days.today, 0),
          level: row.level,
          seenOn: row.seen_on,
          expiresOn: row.expires_on,
        })),
      ),
      nextCursor:
        rows.length > limit && last !== undefined
          ? encodeCursor({ at: last.expires_on ?? NEVER, id: last.id })
          : null,
    };
  }

  async function listVolunteerEvidence({
    tx,
    input,
  }: Args<{ query: EvidenceQuery }>): Promise<EvidencePage> {
    const { state, requirement, cursor } = input.query;
    const after = place(cursor);
    const days = await evidenceDays(tx, now());
    const counts = await evidenceCounts(tx, days, requirement);
    const found =
      state === 'missing'
        ? await missingPage(tx, requirement, after)
        : await page(tx, days, state, requirement, after, PAGE);
    return { counts, ...found };
  }

  return { page, handlers: { listVolunteerEvidence } };
}

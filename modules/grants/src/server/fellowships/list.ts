// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every fellowship (#119): each award in a fellowship programme, set up or
// not, one query for each table however many there are. What needs doing and
// the cohorts are counted before the filters cut the rows, so the figures at
// the top stay still while someone narrows the list.

import { funderToday } from '@pixel-scientists/db';
import { LANGUAGE, searchKey } from '@pixel-scientists/domain/platform';

import {
  addDays,
  FELLOWSHIP_PAGE_SIZE,
  fellowshipStanding,
  openPause,
} from '../../contracts/index.ts';
import type {
  FellowshipCohort,
  FellowshipList,
  FellowshipNeed,
  FellowshipQuery,
  FellowshipRow,
  FellowshipStanding,
} from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import type { Args } from '../programme/context.ts';
import { changesOf, fellowshipDb, fellowshipsOf, isCalledOff, reviewsOf } from './tables.ts';

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), [row]);
    else group.push(row);
  }
  return groups;
}

interface Built {
  readonly row: FellowshipRow;
  readonly needs: ReadonlySet<FellowshipNeed>;
  readonly hostId: string | null;
  readonly extended: boolean;
}

const standingOrder: Record<FellowshipStanding, number> = {
  paused: 0,
  active: 1,
  upcoming: 2,
  ended_early: 3,
  finished: 3,
};

/** Those to set up first, then by standing, then the soonest end, or the latest for those over. */
function byStanding(a: Built, b: Built): number {
  const place = ({ row }: Built) => (row.standing === null ? -1 : standingOrder[row.standing]);
  const over = place(a) === 3 ? -1 : 1;
  return (
    place(a) - place(b) ||
    over * (a.row.endsOn ?? '').localeCompare(b.row.endsOn ?? '') ||
    a.row.fellow.localeCompare(b.row.fellow, LANGUAGE)
  );
}

function cohortsOf(all: readonly Built[]): FellowshipCohort[] {
  const groups = groupBy(
    all.filter(({ row }) => row.cohort !== null),
    ({ row }) => row.cohort ?? '',
  );
  return [...groups]
    .map(([cohort, members]) => {
      const count = (...standings: FellowshipStanding[]) =>
        members.filter(({ row }) => row.standing !== null && standings.includes(row.standing))
          .length;
      return {
        cohort,
        fellows: members.length,
        upcoming: count('upcoming'),
        current: count('active', 'paused'),
        finished: count('finished'),
        endedEarly: count('ended_early'),
        extended: members.filter(({ extended }) => extended).length,
        hosts: new Set(members.flatMap(({ hostId }) => (hostId === null ? [] : [hostId]))).size,
      };
    })
    .sort((a, b) => b.cohort.localeCompare(a.cohort, LANGUAGE, { numeric: true }));
}

export async function listFellowships({
  tx,
  input,
}: Args<{ query: FellowshipQuery }>): Promise<FellowshipList> {
  const { query } = input;
  const db = fellowshipDb(tx);
  const [today, programmes, awards, records] = await Promise.all([
    funderToday(tx),
    db
      .selectFrom('grants.programme')
      .select(['id', 'title'])
      .where('kind', '=', 'fellowship')
      .orderBy('title')
      .execute(),
    db
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'a.id',
        'a.organisation_id',
        'a.applicant_person_id',
        'r.id as round_id',
        'r.title as round_title',
        'p.id as programme_id',
        'p.title as programme_title',
      ])
      .where('p.kind', '=', 'fellowship')
      .where('d.outcome', '=', 'accepted')
      .where('d.amount_minor', 'is not', null)
      .execute(),
    fellowshipsOf(tx),
  ]);
  const recordOf = new Map(records.map((record) => [record.application_id, record]));
  const ids = records.map((record) => record.id);
  const [changes, reviews, names] = await Promise.all([
    changesOf(tx, ids),
    reviewsOf(tx, ids),
    applicantNames(tx, [
      ...awards.map(applicantParty),
      ...records.flatMap((record) =>
        record.host_organisation_id === null ? [] : [record.host_organisation_id],
      ),
    ]),
  ]);
  const changesBy = groupBy(changes, (change) => change.fellowship_id);
  const reviewsBy = groupBy(reviews, (review) => review.fellowship_id);
  const soon = addDays(today, 90);

  const all = awards.map((award): Built => {
    const record = recordOf.get(award.id);
    const base = {
      submissionId: award.id,
      fellow: names.get(applicantParty(award)) ?? '',
      programme: { id: award.programme_id, title: award.programme_title },
      round: { id: award.round_id, title: award.round_title },
    };
    if (record === undefined) {
      return {
        row: {
          ...base,
          title: '',
          host: null,
          cohort: null,
          standing: null,
          startsOn: null,
          endsOn: null,
          nextReview: null,
          lateBack: false,
        },
        needs: new Set(['set_up']),
        hostId: null,
        extended: false,
      };
    }
    const own = changesBy.get(record.id) ?? [];
    const standing = fellowshipStanding(
      { startsOn: record.starts_on, endsOn: record.ends_on },
      own,
      today,
    );
    const next = (reviewsBy.get(record.id) ?? []).find(
      (review) => review.held_on === null && !isCalledOff(review, own),
    );
    const running = standing === 'active' || standing === 'paused';
    const back = openPause(own, today)?.expectedBackOn ?? null;
    const lateBack = standing === 'paused' && back !== null && back < today;
    // Nobody is chased for a review while the fellow is away.
    const overdue = next !== undefined && next.due_on < today && standing !== 'paused';
    const needs = new Set<FellowshipNeed>();
    if (overdue) needs.add('review_overdue');
    if (lateBack) needs.add('late_back');
    if (running && record.ends_on <= soon) needs.add('ending');
    return {
      row: {
        ...base,
        title: record.title,
        host:
          record.host_organisation_id === null
            ? null
            : (names.get(record.host_organisation_id) ?? ''),
        cohort: record.cohort,
        standing,
        startsOn: record.starts_on,
        endsOn: record.ends_on,
        nextReview: next === undefined ? null : { dueOn: next.due_on, overdue },
        lateBack,
      },
      needs,
      hostId: record.host_organisation_id,
      extended: own.some((change) => change.kind === 'extension'),
    };
  });

  const inProgramme = all.filter(
    ({ row }) => query.programme === undefined || row.programme.id === query.programme,
  );
  const standings = (...wanted: FellowshipStanding[]) =>
    inProgramme.filter(({ row }) => row.standing !== null && wanted.includes(row.standing)).length;
  const need = (key: FellowshipNeed) => inProgramme.filter(({ needs }) => needs.has(key)).length;
  const term = searchKey(query.q ?? '');
  const matching = inProgramme
    .filter(
      ({ row, needs }) =>
        (term === '' || searchKey(`${row.fellow} ${row.host ?? ''} ${row.title}`).includes(term)) &&
        (query.cohort === undefined || query.cohort === '' || row.cohort === query.cohort) &&
        (query.standing === undefined || row.standing === query.standing) &&
        (query.need === undefined || needs.has(query.need)),
    )
    .sort(byStanding)
    .map(({ row }) => row);
  const pages = Math.max(1, Math.ceil(matching.length / FELLOWSHIP_PAGE_SIZE));
  const page = Math.min(Number(query.page ?? '1'), pages);
  return {
    hasProgramme: programmes.length > 0,
    totals: {
      current: standings('active', 'paused'),
      paused: standings('paused'),
      upcoming: standings('upcoming'),
      ended: standings('finished', 'ended_early'),
      needs: {
        set_up: need('set_up'),
        review_overdue: need('review_overdue'),
        late_back: need('late_back'),
        ending: need('ending'),
      },
    },
    cohorts: cohortsOf(inProgramme),
    programmes,
    fellowships:
      query.all === 'yes'
        ? matching
        : matching.slice((page - 1) * FELLOWSHIP_PAGE_SIZE, page * FELLOWSHIP_PAGE_SIZE),
    matching: matching.length,
    page,
    pages,
  };
}

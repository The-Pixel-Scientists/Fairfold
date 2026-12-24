// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The list's filters and page as the address holds them. The address is the
// source of truth, so Back, a bookmark and a shared link all show the same
// list. The contract's own query schema reads it, so a hand-edited address
// is refused the way the API would refuse it.

import { submissionQuerySchema } from '../../contracts/index.ts';
import type { SubmissionQuery, SubmissionSort } from '../../contracts/index.ts';
import type { SortState } from '@pixel-scientists/ui';

/** In the order they appear in the address. The order follows, and a page's `cursor` comes last. */
const FILTER_KEYS = [
  'programmeId',
  'roundId',
  'stageId',
  'status',
  'outcome',
  'eligibility',
  'late',
  'organisationId',
  'applicantPersonId',
  'q',
] as const;

const ORDER_KEYS = ['sort', 'dir'] as const;

type FilterKey = (typeof FILTER_KEYS)[number];

/** A change to filters: a value sets one, undefined clears it. */
export type FilterChange = Partial<Record<FilterKey, string | undefined>>;

/** "?status=submitted", or an empty string when there is nothing to say. */
export function searchOf(query: SubmissionQuery): string {
  const params = new URLSearchParams();
  for (const key of [...FILTER_KEYS, ...ORDER_KEYS, 'cursor'] as const) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The query after a filter changes. Any change returns to the first page, and
 * a round belongs to one programme and a stage to one round, so changing a
 * programme clears both and changing a round clears the stage. The order
 * stays as it was.
 */
export function withFilter(query: SubmissionQuery, change: FilterChange): SubmissionQuery {
  const cleared: FilterChange =
    'programmeId' in change
      ? { roundId: undefined, stageId: undefined }
      : 'roundId' in change
        ? { stageId: undefined }
        : {};
  const next: Record<string, string> = {};
  for (const key of FILTER_KEYS) {
    const value = { ...query, ...cleared, ...change }[key];
    if (value !== undefined) next[key] = String(value);
  }
  return submissionQuerySchema.parse({ ...next, ...orderOf(query) });
}

/** The filters alone, in the address's words: the same for every page and order of one list. */
export function filterSearchOf(query: SubmissionQuery): string {
  return searchOf(withSort(query, { key: 'submitted', direction: 'descending' }));
}

/** The order a query asks for, and nothing else of it. */
export function orderOf({ sort, dir }: SubmissionQuery): Pick<SubmissionQuery, 'sort' | 'dir'> {
  return { ...(sort !== undefined && { sort }), ...(dir !== undefined && { dir }) };
}

/** The sorted column, for the table: the latest submitted first unless the query says otherwise. */
export function sortOf({ sort, dir }: SubmissionQuery): SortState {
  const direction = dir ?? (sort === undefined ? 'desc' : 'asc');
  return {
    key: sort ?? 'submitted',
    direction: direction === 'desc' ? 'descending' : 'ascending',
  };
}

/** The query in a new order, from its first page. The list's own order leaves the address clean. */
export function withSort(query: SubmissionQuery, { key, direction }: SortState): SubmissionQuery {
  const rest = withCursor(query, undefined);
  delete rest.sort;
  delete rest.dir;
  if (key === 'submitted' && direction === 'descending') return rest;
  return {
    ...rest,
    sort: key as SubmissionSort,
    ...(direction === 'descending' && { dir: 'desc' as const }),
  };
}

export function withCursor(query: SubmissionQuery, cursor: string | undefined): SubmissionQuery {
  const rest = { ...query };
  delete rest.cursor;
  return cursor === undefined ? rest : { ...rest, cursor };
}

/** True when any filter is set. A page of results is not a filter, and nor is their order. */
export function isFiltered(query: SubmissionQuery): boolean {
  return FILTER_KEYS.some((key) => query[key] !== undefined);
}

/** How many of the filters a person can see on the list are in use, for the Filters button. */
export function filtersInUse(query: SubmissionQuery): number {
  const shown = ['programmeId', 'roundId', 'stageId', 'eligibility', 'late', 'q'] as const;
  const status = query.status !== undefined || query.outcome !== undefined ? 1 : 0;
  return shown.filter((key) => query[key] !== undefined).length + status;
}

/**
 * The one Status choice the list offers, from the address: still waiting,
 * an outcome sent to the applicant, or withdrawn (#245).
 */
export type StatusChoice = '' | 'submitted' | 'withdrawn' | 'accepted' | 'waitlisted' | 'declined';

export function statusChoiceOf(query: SubmissionQuery): StatusChoice {
  if (query.status === 'withdrawn') return 'withdrawn';
  if (query.outcome !== undefined && query.outcome !== 'none') return query.outcome;
  if (query.status === 'submitted') return 'submitted';
  return '';
}

/** The filters a Status choice sets: "Submitted" means no decision sent yet. */
export function statusChange(choice: StatusChoice): FilterChange {
  switch (choice) {
    case '':
      return { status: undefined, outcome: undefined };
    case 'submitted':
      return { status: 'submitted', outcome: 'none' };
    case 'withdrawn':
      return { status: 'withdrawn', outcome: undefined };
    default:
      return { status: undefined, outcome: choice };
  }
}

/** What `call()` takes for the list route: the contract's input, where `late` is still text. */
export function callQuery(query: SubmissionQuery) {
  const { late, ...rest } = query;
  return late === undefined ? rest : { ...rest, late: String(late) };
}

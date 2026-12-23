// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { submissionQuerySchema } from '../../contracts/index.ts';
import {
  callQuery,
  filtersInUse,
  isFiltered,
  searchOf,
  orderOf,
  sortOf,
  statusChange,
  statusChoiceOf,
  withCursor,
  withFilter,
  withSort,
} from './query.ts';

const ROUND = '11111111-2222-4333-8444-555555555555';
const STAGE = '66666666-7777-4888-8999-000000000000';
const PROGRAMME = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('searchOf', () => {
  it('is empty when nothing is chosen', () => {
    expect(searchOf({})).toBe('');
  });

  it('writes each filter in a fixed order, and the page last', () => {
    expect(
      searchOf({
        cursor: 'abc_1',
        late: true,
        status: 'submitted',
        stageId: STAGE,
        roundId: ROUND,
      }),
    ).toBe(`?roundId=${ROUND}&stageId=${STAGE}&status=submitted&late=true&cursor=abc_1`);
  });

  it('writes a late filter of false, which is a filter', () => {
    expect(searchOf({ late: false })).toBe('?late=false');
  });

  it('reads back what it wrote, through the contract', () => {
    const query = { programmeId: PROGRAMME, eligibility: 'stopped', late: false } as const;
    const record = Object.fromEntries(new URLSearchParams(searchOf(query)));
    expect(submissionQuerySchema.parse(record)).toEqual(query);
  });
});

describe('the order', () => {
  it('is the latest submitted first until a heading is pressed', () => {
    expect(sortOf({})).toEqual({ key: 'submitted', direction: 'descending' });
    expect(sortOf({ sort: 'stage' })).toEqual({ key: 'stage', direction: 'ascending' });
    expect(sortOf({ sort: 'stage', dir: 'desc' })).toEqual({
      key: 'stage',
      direction: 'descending',
    });
  });

  it('keeps the filters, starts from the first page and stays out of the address when it is the usual one', () => {
    const query = { status: 'submitted', cursor: 'abc_1' } as const;
    const byName = withSort(query, { key: 'organisation', direction: 'descending' });
    expect(searchOf(byName)).toBe('?status=submitted&sort=organisation&dir=desc');
    expect(searchOf(withSort(byName, { key: 'submitted', direction: 'descending' }))).toBe(
      '?status=submitted',
    );
    expect(searchOf(withSort({}, { key: 'submitted', direction: 'ascending' }))).toBe(
      '?sort=submitted',
    );
  });

  it('survives a change of filter, and is not one', () => {
    const query = { sort: 'stage', dir: 'desc', late: true } as const;
    expect(withFilter(query, { late: undefined })).toEqual({ sort: 'stage', dir: 'desc' });
    expect(orderOf(query)).toEqual({ sort: 'stage', dir: 'desc' });
    expect(isFiltered({ sort: 'stage' })).toBe(false);
  });
});

describe('withFilter', () => {
  it('sets a filter and returns to the first page', () => {
    expect(
      withFilter({ status: 'submitted', cursor: 'abc_1' }, { eligibility: 'eligible' }),
    ).toEqual({
      status: 'submitted',
      eligibility: 'eligible',
    });
  });

  it('clears a filter given as undefined', () => {
    expect(withFilter({ status: 'submitted', late: true }, { status: undefined })).toEqual({
      late: true,
    });
  });

  it('clears the round and stage when the programme changes, and the stage when the round does', () => {
    const query = { programmeId: PROGRAMME, roundId: ROUND, stageId: STAGE } as const;
    expect(withFilter(query, { programmeId: undefined })).toEqual({});
    expect(withFilter(query, { roundId: undefined })).toEqual({ programmeId: PROGRAMME });
    expect(withFilter({ roundId: ROUND, stageId: STAGE }, { roundId: ROUND })).toEqual({
      roundId: ROUND,
    });
  });

  it('keeps a stage that is changed on its own', () => {
    expect(withFilter({ roundId: ROUND }, { stageId: STAGE })).toEqual({
      roundId: ROUND,
      stageId: STAGE,
    });
  });

  it('refuses a value the contract would refuse', () => {
    expect(() => withFilter({}, { roundId: 'spring' })).toThrow();
  });
});

describe('withCursor', () => {
  it('sets and removes the page without touching the filters', () => {
    expect(withCursor({ status: 'submitted' }, 'abc_1')).toEqual({
      status: 'submitted',
      cursor: 'abc_1',
    });
    expect(withCursor({ status: 'submitted', cursor: 'abc_1' }, undefined)).toEqual({
      status: 'submitted',
    });
  });
});

describe('isFiltered', () => {
  it('counts a filter and not a page', () => {
    expect(isFiltered({})).toBe(false);
    expect(isFiltered({ cursor: 'abc_1' })).toBe(false);
    expect(isFiltered({ late: false })).toBe(true);
  });
});

describe('callQuery', () => {
  it('gives the API late as the text it reads', () => {
    expect(callQuery({ status: 'submitted', late: true })).toEqual({
      status: 'submitted',
      late: 'true',
    });
    expect(callQuery({ late: false })).toEqual({ late: 'false' });
    expect(callQuery({ status: 'withdrawn' })).toEqual({ status: 'withdrawn' });
  });
});

describe('the Status choice (#245)', () => {
  it('reads "Submitted" as no decision sent, an outcome as sent, and withdrawn as itself', () => {
    expect(statusChange('submitted')).toEqual({ status: 'submitted', outcome: 'none' });
    expect(statusChange('declined')).toEqual({ status: undefined, outcome: 'declined' });
    expect(statusChange('withdrawn')).toEqual({ status: 'withdrawn', outcome: undefined });
    expect(statusChange('')).toEqual({ status: undefined, outcome: undefined });
    for (const choice of ['submitted', 'accepted', 'withdrawn', ''] as const) {
      expect(statusChoiceOf(withFilter({}, statusChange(choice)))).toBe(choice);
    }
  });

  it('counts the filters in use for the Filters button, status and outcome as one', () => {
    expect(filtersInUse({})).toBe(0);
    expect(filtersInUse({ status: 'submitted', outcome: 'none', q: 'Allotment' })).toBe(2);
  });
});

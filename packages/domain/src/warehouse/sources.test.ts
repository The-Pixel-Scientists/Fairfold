// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  createSourceSchema,
  figureInputSchema,
  sourceProblemMessages,
  sourceProblems,
} from './sources.ts';

const figure = { column: 'risk_score', label: 'Risk score', help: '', type: 'number', options: [] };
const source = {
  name: 'Risk model',
  feedId: '01890a5d-ac96-774b-bcce-b302099a8057',
  record: 'organisation',
  table: 'organisation_risk',
  idColumn: 'organisation_id',
  dateColumn: null,
  figures: [figure],
  schedule: 'daily',
};

const messages = (value: unknown) =>
  (createSourceSchema.safeParse(value).error?.issues ?? []).map(({ path }) => path.join('.'));

describe('a source', () => {
  it('names a table, an id column and at least one figure', () => {
    expect(messages(source)).toEqual([]);
    expect(messages({ ...source, figures: [] })).toEqual(['figures']);
    expect(messages({ ...source, dateColumn: 'as_of' })).toEqual([]);
  });

  it.each(['risk; DROP TABLE x', 'other.risk', '"risk"', '`risk`', '1risk', 'a'.repeat(64), ''])(
    'refuses %j as a table',
    (table) => {
      expect(messages({ ...source, table })).toEqual(['table']);
    },
  );

  it('brings each column back once', () => {
    expect(messages({ ...source, figures: [figure, { ...figure, column: 'RISK_SCORE' }] })).toEqual(
      ['figures'],
    );
  });

  it('is about organisations or grants, never people', () => {
    expect(messages({ ...source, record: 'person' })).toEqual(['record']);
  });
});

describe('a list figure', () => {
  const list = (labels: string[]) =>
    figureInputSchema.safeParse({
      ...figure,
      type: 'select',
      options: labels.map((label) => ({ label, tone: null })),
    }).success;

  it('needs two different choices, and no other kind has any', () => {
    expect(list(['High', 'Low'])).toBe(true);
    expect(list(['High'])).toBe(false);
    expect(list(['High', 'high'])).toBe(false);
    expect(
      figureInputSchema.safeParse({ ...figure, options: [{ label: 'High', tone: 'red' }] }).success,
    ).toBe(false);
  });
});

it('has words for every problem', () => {
  expect(Object.keys(sourceProblemMessages).sort()).toEqual([...sourceProblems].sort());
});

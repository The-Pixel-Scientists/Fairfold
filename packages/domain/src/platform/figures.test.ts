// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  choiceKey,
  figureKey,
  figureValue,
  readFigures,
  shownFigures,
  warehouseDay,
  type Figure,
  type FigureType,
} from './figures.ts';

const figure = (type: FigureType, options: Figure['options'] = []): Figure => ({
  key: 'wh_figure',
  label: 'Figure',
  help: '',
  type,
  column: 'figure',
  options,
});

describe('keys', () => {
  it('come from the column, and are never one already taken', () => {
    expect(figureKey('Risk_Score', new Set())).toBe('wh_risk_score');
    expect(figureKey('risk_score', new Set(['wh_risk_score']))).toBe('wh_risk_score_2');
    expect(figureKey('_', new Set())).toBe('wh_figure');
    expect(choiceKey('Very high', new Set(['c_very_high']))).toBe('c_very_high_2');
    expect(choiceKey('Élevé', new Set())).toBe('c_eleve');
    expect(choiceKey('高', new Set())).toBe('c_choice');
  });

  it('fit the shape every own field key has, however long the name', () => {
    const long = figureKey('a'.repeat(63), new Set());
    expect(long.length).toBeLessThanOrEqual(40);
    expect(readFigures([{ ...figure('number'), key: long }])).toHaveLength(1);
  });
});

describe('a cell of the warehouse table', () => {
  it.each([
    ['number', '12.5', 12.5],
    ['number', '0.30000000000000004', 0.3],
    ['number', '1.2E3', 1200],
    ['number', '-4', -4],
    ['number', '1,200', undefined],
    ['number', 'NaN', undefined],
    ['number', 'Infinity', undefined],
    ['number', '1e30', undefined],
    ['money', '1200.50', 120_050],
    ['money', '0.1', 10],
    ['money', '-3.005', -300],
    ['money', '£12', undefined],
    ['yes_no', 'true', true],
    ['yes_no', 'F', false],
    ['yes_no', '1', true],
    ['yes_no', 'maybe', undefined],
    ['date', '2026-12-28', '2026-12-28'],
    ['date', '2026-12-28 09:30:00+00', '2026-12-28'],
    ['date', '2026-02-30', undefined],
    ['date', '28/12/2026', undefined],
    ['text', '  Rural fringe ', 'Rural fringe'],
    ['text', '   ', null],
    ['number', null, null],
  ] as const)('of kind %s reads %j as %j', (type, cell, value) => {
    const read = figureValue(figure(type), cell, 'GBP');
    if (type === 'money' && typeof value === 'number') expect(read).toBeCloseTo(value, -0.5);
    else expect(read).toEqual(value);
  });

  it('keeps money to the currency’s own smallest unit', () => {
    expect(figureValue(figure('money'), '1200', 'JPY')).toBe(1200);
    expect(figureValue(figure('money'), '19.99', 'GBP')).toBe(1999);
  });

  it('matches a choice whatever its capitals, and no other word', () => {
    const risk = figure('select', [
      { key: 'c_high', label: 'High', tone: 'red' },
      { key: 'c_low', label: 'Low', tone: null },
    ]);
    expect(figureValue(risk, ' HIGH ', 'GBP')).toBe('c_high');
    expect(figureValue(risk, 'Medium', 'GBP')).toBeUndefined();
  });
});

it('reads a day from a date or a moment', () => {
  expect(warehouseDay('2026-12-28T00:00:00Z')).toBe('2026-12-28');
  expect(warehouseDay('2026-12-281')).toBeNull();
  expect(warehouseDay('')).toBeNull();
});

it('shows only figures that are still defined and still suit their kind', () => {
  const kept = { wh_figure: 4, wh_gone: 5 };
  expect(shownFigures([figure('number')], kept)).toEqual({ wh_figure: 4 });
  expect(shownFigures([figure('select')], kept)).toEqual({});
  expect(shownFigures([figure('number')], null)).toEqual({});
});

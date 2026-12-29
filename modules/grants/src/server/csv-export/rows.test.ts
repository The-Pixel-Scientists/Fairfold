// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a saved view's CSV writes a money answer: an amount a spreadsheet adds
// up, with its currency in the heading, or beside it where the rows hold more
// than one. No database is needed; the rows read are tested with the job.

import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { describe, expect, it } from 'vitest';

import { csvText } from '@pixel-scientists/domain/platform';

import { answerCells, exportPlan, moneyColumns, type ExportRow, type ExportView } from './rows.ts';

const form = (currency: string) =>
  formDefinitionSchema.parse({
    sections: [
      {
        id: 's_about',
        title: 'About',
        fields: [
          { id: 'f_aim', type: 'short_text', label: 'Aim', classification: 'internal' },
          {
            id: 'f_amount',
            type: 'currency',
            currency,
            label: 'How much do you need?',
            classification: 'internal',
          },
        ],
      },
    ],
  });

const pounds = form('GBP');
const euros = form('EUR');
const amount = pounds.sections[0]?.fields.find((field) => field.id === 'f_amount');
const aim = pounds.sections[0]?.fields.find((field) => field.id === 'f_aim');

const view: ExportView = {
  name: 'Asked for',
  filter: {},
  sort: { by: 'submittedAt', direction: 'desc' },
  columns: [
    { kind: 'answer', fieldId: 'f_aim' },
    { kind: 'answer', fieldId: 'f_amount' },
  ],
};

const row = (
  definition: ExportRow['definition'],
  answers: ExportRow['answers'],
  id = 'a',
): ExportRow => ({
  id,
  status: 'submitted',
  submittedAt: null,
  late: false,
  organisationId: 'o',
  answers,
  definition,
  programme: 'Fund',
  round: '2026',
  stage: 'Panel',
  eligibility: null,
});

const asked = (amountMinor: number, currency = 'GBP') => ({ amountMinor, currency });

describe('a money answer in a saved view CSV', () => {
  it('is a plain amount in major units, with the currency in the heading', () => {
    const rows = [
      row(pounds, { f_aim: 'A roof', f_amount: asked(980_000) }),
      row(pounds, { f_aim: 'A van', f_amount: asked(1_234_550) }),
      row(pounds, { f_aim: 'Nothing asked' }),
    ];

    expect(exportPlan(view, rows).heading).toEqual([
      'Application id',
      'Aim',
      'How much do you need? (GBP)',
    ]);
    const currencies = moneyColumns(view, rows).get('f_amount');
    expect(answerCells(amount, asked(980_000), currencies)).toEqual(['9800.00']);
    expect(answerCells(amount, asked(1_234_550), currencies)).toEqual(['12345.50']);
    expect(answerCells(amount, undefined, currencies)).toEqual(['']);
  });

  it('stays a number below zero, and has no decimals in a currency with none', () => {
    expect(answerCells(amount, asked(-1_250))).toEqual(['-12.50']);
    expect(answerCells(amount, asked(5_000, 'JPY'))).toEqual(['5000']);
    // The writer leaves it alone: no apostrophe, no quotation marks.
    expect(csvText(['Amount'], [answerCells(amount, asked(-1_250))])).toBe(
      '\uFEFFAmount\r\n-12.50\r\n',
    );
  });

  it('puts the currency in a cell of its own where the rows hold more than one', () => {
    const rows = [
      row(pounds, { f_amount: asked(980_000) }, 'a'),
      row(euros, { f_amount: asked(500_000, 'EUR') }, 'b'),
      row(pounds, {}, 'c'),
    ];

    expect(exportPlan(view, rows).heading).toEqual([
      'Application id',
      'Aim',
      'How much do you need?',
      'How much do you need?: currency',
    ]);
    const currencies = moneyColumns(view, rows).get('f_amount');
    expect(currencies).toEqual(['GBP', 'EUR']);
    expect(answerCells(amount, asked(980_000), currencies)).toEqual(['9800.00', 'GBP']);
    expect(answerCells(amount, asked(500_000, 'EUR'), currencies)).toEqual(['5000.00', 'EUR']);
    expect(answerCells(amount, undefined, currencies)).toEqual(['', '']);
  });

  it('leaves every other answer, and a heading with no money under it, as they were', () => {
    const rows = [row(pounds, { f_aim: 'A roof' })];

    expect(exportPlan(view, rows).heading).toEqual([
      'Application id',
      'Aim',
      'How much do you need?',
    ]);
    expect(moneyColumns(view, rows).size).toBe(0);
    expect(answerCells(aim, 'A roof')).toEqual(['A roof']);
    expect(answerCells(undefined, 'A roof')).toEqual(['']);
  });
});

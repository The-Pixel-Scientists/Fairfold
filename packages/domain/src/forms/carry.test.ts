// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { carriedAnswers } from './carry.ts';
import { exampleInput } from './fixture.ts';
import { formDefinitionSchema } from './rules.ts';

const form = (...fields: object[]) =>
  formDefinitionSchema.parse({ sections: [{ id: 's_one', title: 'One', fields }] });

const text = (id: string, label: string, more: object = {}) => ({
  id,
  type: 'short_text',
  label,
  ...more,
});

const carried = (
  from: object[],
  answers: Record<string, unknown>,
  to: object[],
  already: Record<string, unknown> = {},
) =>
  carriedAnswers(
    { definition: form(...from), answers },
    { definition: form(...to), answers: already },
  );

describe('answers carried from one form to another', () => {
  it('fill the same form, but for its files and what decides who can apply', () => {
    const definition = formDefinitionSchema.parse(exampleInput);
    const answers = {
      f_charity: true,
      f_orgname: 'Quillfeather',
      f_kind: 'equipment',
      f_people: 40,
    };
    expect(carriedAnswers({ definition, answers }, { definition, answers: {} })).toEqual({
      f_orgname: 'Quillfeather',
      f_people: 40,
    });
  });

  it('carry an opinion on a scale, and never a promise', () => {
    const options = [
      { value: 'agree', label: 'Agree' },
      { value: 'disagree', label: 'Disagree' },
    ];
    const label = 'How far do you agree that the last grant helped?';
    const scale = { id: 'f_a', type: 'single_choice', label, options, scale: true };
    const promise = { id: 'f_b', type: 'single_choice', label: 'Do you agree?', options };
    const questions = [scale, promise];
    expect(carried(questions, { f_a: 'agree', f_b: 'agree' }, questions)).toEqual({
      f_a: 'agree',
    });
  });

  it('leave out a date the new form does not take', () => {
    const when = { id: 'f_when', type: 'date', label: 'When does it start?' };
    const later = { ...when, earliest: '2027-04-01' };
    expect(carried([when], { f_when: '2026-04-01' }, [later])).toEqual({});
    expect(carried([when], { f_when: '2027-04-01' }, [later])).toEqual({ f_when: '2027-04-01' });
  });

  it('never replace an answer already given, and treat a blank one as none', () => {
    const questions = [text('f_a', 'Your name'), text('f_b', 'Your town')];
    const answers = { f_a: 'Old name', f_b: 'Old town' };
    expect(carried(questions, answers, questions, { f_a: 'New name', f_b: '  ' })).toEqual({
      f_b: 'Old town',
    });
  });

  it('find the same question by its place in the question bank, or by its words', () => {
    const bankQuestion = '7f1d1c0e-8f55-4c35-9b8e-6a1f0c2f7d11';
    const from = [
      text('f_a', 'What do you do?', { bankQuestion }),
      text('f_b', 'Where do you  work?'),
      text('f_c', 'Anything else?'),
    ];
    const to = [
      text('f_x', 'Tell us what you do', { bankQuestion }),
      text('f_y', 'where do you work? '),
      text('f_z', 'Something new'),
    ];
    expect(carried(from, { f_a: 'Food', f_b: 'Leeds', f_c: 'No' }, to)).toEqual({
      f_x: 'Food',
      f_y: 'Leeds',
    });
  });

  it('leave out words two questions share, since either could be meant', () => {
    const twice = [text('f_a', 'Name'), text('f_b', 'Name')];
    const once = [text('f_x', 'Name')];
    expect(carried(twice, { f_a: 'Ada', f_b: 'Bo' }, once)).toEqual({});
    expect(carried(once, { f_x: 'Ada' }, twice)).toEqual({});
  });

  it('leave out an answer of another type, or one the new question refuses', () => {
    const from = [text('f_a', 'How many?'), text('f_b', 'Describe it')];
    const to = [
      { id: 'f_x', type: 'number', label: 'How many?' },
      text('f_b', 'Describe it', { maxCharacters: 5 }),
    ];
    expect(carried(from, { f_a: '12', f_b: 'Much too long' }, to)).toEqual({});
  });

  it('match a choice by its words, and drop it whole where one has gone', () => {
    const options = (...pairs: string[][]) => pairs.map(([value, label]) => ({ value, label }));
    const choice = (id: string, list: object[], type = 'multiple_choice') => ({
      id,
      type,
      label: 'Who for?',
      options: list,
    });
    const old = options(['a', 'Young people'], ['b', 'Older people']);
    const answers = { f_a: ['a', 'b'] };
    expect(
      carried([choice('f_a', old)], answers, [
        choice('f_x', options(['one', 'Older people'], ['two', 'young people'])),
      ]),
    ).toEqual({ f_x: ['two', 'one'] });
    const fewer = options(['one', 'Older people'], ['two', 'Families']);
    expect(carried([choice('f_a', old)], answers, [choice('f_x', fewer)])).toEqual({});
    // The question kept its id, so an option kept its meaning when its words changed.
    const reworded = options(['a', 'Children'], ['b', 'Older people']);
    expect(carried([choice('f_a', old)], answers, [choice('f_a', reworded)])).toEqual(answers);
  });

  it('leave out what somebody promises, which they do afresh each time', () => {
    const options = [
      { value: 'true', label: 'What I have told you is true' },
      { value: 'may', label: 'I may apply for the organisation' },
    ];
    const all = { id: 'f_all', type: 'multiple_choice', label: 'Your promises', options };
    const agree = { id: 'f_agree', type: 'yes_no', label: 'Do you agree to our terms?' };
    const answers = { f_all: ['true', 'may'], f_agree: true };
    const promises = [{ ...all, minSelections: 2 }, agree];
    expect(carried(promises, answers, promises)).toEqual({});
    expect(carried([all], { f_all: ['true'] }, [all])).toEqual({ f_all: ['true'] });
  });

  it('carry a table only where its columns are the same', () => {
    const table = (...columns: string[]) => ({
      id: 'f_t',
      type: 'table',
      label: 'Costs',
      rowNoun: 'cost',
      columns: columns.map((id) => ({ id, type: 'short_text', label: id })),
    });
    const answers = { f_t: [{ c_a: 'Hall', c_b: 'Weekly' }] };
    expect(carried([table('c_a', 'c_b')], answers, [table('c_b', 'c_a')])).toEqual(answers);
    expect(carried([table('c_a', 'c_b')], answers, [table('c_a')])).toEqual({});
  });

  it('leave out money in another currency, in a question or a table', () => {
    const amount = (currency: string) => ({
      id: 'f_sum',
      type: 'currency',
      label: 'What did it cost?',
      currency,
    });
    const costs = (currency: string) => ({
      id: 'f_t',
      type: 'table',
      label: 'Costs',
      rowNoun: 'cost',
      columns: [{ id: 'c_cost', type: 'currency', label: 'Cost', currency }],
    });
    const euros = { amountMinor: 120_000, currency: 'EUR' };
    const answers = { f_sum: euros, f_t: [{ c_cost: euros }] };
    expect(carried([amount('EUR'), costs('EUR')], answers, [amount('EUR'), costs('EUR')])).toEqual(
      answers,
    );
    expect(carried([amount('EUR'), costs('EUR')], answers, [amount('GBP'), costs('GBP')])).toEqual(
      {},
    );
  });

  it('carry an answer that another one brings into view, and no answer that stays hidden', () => {
    const asked = { id: 'f_web', type: 'yes_no', label: 'Do you have a website?' };
    const address = text('f_url', 'Its address', {
      conditions: [{ field: 'f_web', equals: true }],
    });
    const answers = { f_web: true, f_url: 'example.org' };
    expect(carried([asked, address], answers, [asked, address])).toEqual(answers);
    expect(carried([asked, address], answers, [asked, address], { f_web: false })).toEqual({});
    // Left behind on the old form when the answer before it changed, so it was never an answer there.
    expect(
      carried([asked, address], { ...answers, f_web: false }, [address, asked].reverse()),
    ).toEqual({ f_web: false });
  });
});

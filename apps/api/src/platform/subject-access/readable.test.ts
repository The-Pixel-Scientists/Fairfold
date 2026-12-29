// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  subjectAccessExportSchema,
  type ShownValue,
  type SubjectAccessExport,
} from '@pixel-scientists/domain/platform/subject-access';
import { describe, expect, it } from 'vitest';

import { readableBlocks } from './readable.ts';

const id = (last: number) => `0b8f3a52-6c1d-4e7a-9f20-${String(last).padStart(12, '0')}`;
const cell = (value: unknown, shown?: ShownValue, question?: string) => ({
  value,
  sensitivity: 'personal',
  ...(shown === undefined ? {} : { shown }),
  ...(question === undefined ? {} : { question }),
});

const row = (table: string, cells: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(cells).map(([column, value]) => [
      column.startsWith('f_') ? column : `${table}.${column}`,
      value !== null && typeof value === 'object' && 'sensitivity' in value ? value : cell(value),
    ]),
  );

const fileOf = (modules: SubjectAccessExport['modules'], auditEvents: unknown[] = []) =>
  subjectAccessExportSchema.parse({
    version: 1,
    tenantId: id(1),
    subjectPartyId: id(2),
    createdAt: '2026-12-25T06:00:00.000Z',
    modules,
    auditEvents,
  });

const read = (modules: Record<string, Record<string, unknown[]>>, auditEvents?: unknown[]) =>
  readableBlocks(fileOf(modules, auditEvents), {
    funder: 'Example Foundation',
    timeZone: 'Europe/London',
    formats: 'en-GB',
  });

const ADDED = '2026-07-01T09:30:00.000Z';
const person = {
  'party.person': [
    row('party.person', {
      tenant_id: id(1),
      id: id(2),
      given_name: 'Ada',
      family_name: 'Lovelace',
      phone: null,
      user_id: id(3),
      created_at: ADDED,
      updated_at: '2026-08-01T09:30:00.000Z',
      updated_by: id(4),
    }),
  ],
  'party.consent': [],
};

describe('readableBlocks', () => {
  it('names the person, and leaves out ids, empty columns and who changed a row', () => {
    const { title, blocks } = read({ party: person });
    expect(title).toBe('The personal data we hold about Ada Lovelace');
    expect(blocks[0]).toEqual({
      type: 'paragraph',
      text: 'Example Foundation made this document on 25 December 2026. It is grouped by the part of our records each detail is in.',
    });
    expect(blocks.slice(1, 4)).toEqual([
      { type: 'heading', level: 1, text: 'Organisations and people' },
      { type: 'heading', level: 2, text: 'Name and contact details' },
      {
        type: 'table',
        columns: ['Detail', 'What we hold'],
        widths: [1, 2],
        rows: [
          ['First name', 'Ada'],
          ['Last name', 'Lovelace'],
          ['Added to our records', '1 July 2026 at 10:30am'],
        ],
      },
    ]);
    // A table with no rows is not mentioned.
    expect(JSON.stringify(blocks)).not.toContain('contacted');
    for (const last of [1, 2, 3, 4]) expect(JSON.stringify(blocks)).not.toContain(id(last));
  });

  it('shows a name for an id, a code in words, and days and amounts as people write them', () => {
    const { blocks } = read({
      volunteers: {
        'volunteers.expense_claim': [
          row('volunteers.expense_claim', {
            role_id: cell(id(5), 'Shop assistant'),
            status: 'paid_out',
            total_minor: '1850',
            currency: 'GBP',
            paid_on: '2026-08-09T00:00:00.000Z',
            seen: false,
            created_at: ADDED,
          }),
        ],
        'volunteers.expense_item': [row('volunteers.expense_item', { amount_minor: 820 })],
      },
    });
    const tables = blocks.flatMap((block) => (block.type === 'table' ? [block.rows] : []));
    expect(tables).toEqual([
      [
        ['Role', 'Shop assistant'],
        ['Status', 'Paid out'],
        ['Total', '£18.50'],
        ['Paid on', '9 August 2026'],
        ['Seen', 'No'],
      ],
      // Nothing in the row says which currency it is in, so neither does this.
      [['Amount', '8.20']],
    ]);
  });

  it('puts answers under their questions, and a table of answers after them', () => {
    const { blocks } = read({
      grants: {
        'grants.application': [
          row('grants.application', {
            f_need: cell('refurbish', undefined, 'Why is it needed?'),
            f_costs: cell(
              [{ c_item: 'Paint' }],
              {
                columns: ['Item', 'Cost'],
                rows: [['Paint', { amountMinor: 2500, currency: 'GBP' }]],
              },
              'What will it cost?',
            ),
          }),
        ],
        'grants.progress_report': [
          row('grants.progress_report', {
            answers: cell(
              { f_on: true },
              { answers: [{ question: 'Is it on track?', answer: true }] },
            ),
          }),
        ],
      },
    });
    expect(blocks.filter(({ type }) => type !== 'heading').slice(1, 5)).toEqual([
      expect.objectContaining({ rows: [['Why is it needed?', 'refurbish']] }),
      { type: 'paragraph', text: 'What will it cost?' },
      { type: 'table', columns: ['Item', 'Cost'], rows: [['Paint', '£25']] },
      expect.objectContaining({ rows: [['Is it on track?', 'Yes']] }),
    ]);
  });

  it('lists short rows together in date order, and long ones each on their own', () => {
    const hours = (worked_on: string, note: string) =>
      row('volunteers.hours', { worked_on, minutes: 90, note });
    const list = read({
      volunteers: { 'volunteers.hours': [hours('2026-05-02', ''), hours('2026-05-01', 'Shop')] },
    }).blocks;
    expect(list.slice(2, 4)).toEqual([
      { type: 'heading', level: 2, text: 'Hours: 2' },
      {
        type: 'table',
        columns: ['Worked on', 'Minutes', 'Note'],
        rows: [
          ['1 May 2026', '90', 'Shop'],
          ['2 May 2026', '90', ''],
        ],
      },
    ]);
    const long = read({
      volunteers: {
        'volunteers.hours': [hours('2026-05-02', 'x'.repeat(200)), hours('2026-05-01', 'Shop')],
      },
    }).blocks;
    expect(long.flatMap((block) => (block.type === 'heading' ? [block.text] : []))).toEqual([
      'Volunteers',
      'Hours 1 of 2',
      'Hours 2 of 2',
      'Changes to these records',
    ]);
  });

  it('never drops a value when two columns share a name', () => {
    const checked_at = '2026-05-01T10:00:00.000Z';
    const { blocks } = read({
      volunteers: {
        'volunteers.booking': [
          row('volunteers.booking', { checked: 'first', checked_at }),
          row('volunteers.booking', { checked: 'second', checked_at }),
        ],
      },
    });
    const text = JSON.stringify(blocks);
    for (const word of ['First', 'Second', '1 May 2026 at 11am']) expect(text).toContain(word);
  });

  it('writes a year and an amount inside a stored list as people write them', () => {
    const { blocks } = read({
      grants: {
        'grants.variation_request': [
          row('grants.variation_request', {
            kind: 'budget',
            moves: [
              {
                to: { year: 2026, quarter: 4, category: 'Equipment' },
                from: { year: 2026, quarter: 4, category: 'Staff' },
                amountMinor: 60000,
              },
            ],
          }),
        ],
      },
    });
    const tables = blocks.flatMap((block) => (block.type === 'table' ? [block.rows] : []));
    expect(tables).toEqual([
      [
        ['Kind', 'Budget'],
        [
          'Moves',
          'To: Year: 2026\nQuarter: 4\nCategory: Equipment\nFrom: Year: 2026\nQuarter: 4\nCategory: Staff\nAmount: 600.00',
        ],
      ],
    ]);
  });

  it('says how long the history of changes is, and lists none of it', () => {
    const event = {
      id: id(9),
      occurredAt: ADDED,
      action: 'party.person.updated',
      entityType: 'party.person',
      entityId: id(2),
      actor: { kind: 'staff' },
      changes: {},
    };
    const { blocks } = read({ party: person }, [event, event]);
    expect(blocks.at(-1)).toMatchObject({
      text: expect.stringContaining('with 2 entries that name you.') as string,
    });
    expect(read({ party: person }, [event]).blocks.at(-1)).toMatchObject({
      text: expect.stringContaining('with 1 entry that names you.') as string,
    });
    expect(JSON.stringify(blocks)).not.toContain('party.person.updated');
  });
});

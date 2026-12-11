// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { Refused } from '../registries/parse.ts';
import { csvRows, csvToList, looksLikeCsv } from './csv.ts';
import { checkList } from './list.ts';

/** Invented designations in the FCDO's own CSV layout, quirks and all. */
const fixture = readFileSync(new URL('./fixtures/sanctions-list.csv', import.meta.url), 'utf8');

describe('csvRows', () => {
  it('reads quoted cells with commas, line breaks and doubled quotes, and either line ending', () => {
    expect(csvRows('a,"b, ""c""\nd",e\r\nf,,g\n')).toEqual([
      ['a', 'b, "c"\nd', 'e'],
      ['f', '', 'g'],
    ]);
  });

  it('refuses a quote left open', () => {
    expect(() => csvRows('a,"b\n')).toThrow(Refused);
  });
});

describe('looksLikeCsv', () => {
  it('knows the CSV by its report date or header, and JSON by neither', () => {
    expect(looksLikeCsv(fixture)).toBe(true);
    expect(looksLikeCsv('Last Updated,Unique ID,OFSI Group ID\n')).toBe(true);
    expect(looksLikeCsv('{"publishedOn": "2026-12-01"}')).toBe(false);
  });
});

describe('csvToList', () => {
  it('gathers each designation from its rows, as the JSON reader takes it', () => {
    const { publishedOn, designations } = csvToList(fixture);
    expect(publishedOn).toBe('2026-12-01');
    expect(designations).toEqual([
      {
        id: 'TST0101',
        kind: 'individual',
        regime: 'Invented regime one',
        designatedOn: '2024-03-01',
        names: [
          { type: 'primary', name: 'Zorvan QUILLBRIGHT' },
          { type: 'alias', name: 'Zorvan Q. BRIGHTQUILL' },
          { type: 'alias', name: 'Zorvan QUILBRIGHT' },
        ],
        // A date of birth it cannot read (99/99/19yy) is left out.
        datesOfBirth: ['1970-02-03', '1971'],
        nationalities: ['Testland', 'Exampleland'],
        country: 'Testland',
      },
      {
        id: 'TST0102',
        kind: 'individual',
        regime: 'Invented regime one',
        designatedOn: '2023-07-15',
        names: [{ type: 'primary', name: 'Mirela TAVENDISH-ORR' }],
        datesOfBirth: ['1985-11'],
        nationalities: [],
        country: null,
      },
      expect.objectContaining({
        id: 'TST0103',
        kind: 'entity',
        names: [
          { type: 'primary', name: 'NORTHGATE INVENTED HOLDINGS LIMITED' },
          { type: 'alias', name: 'NIH TRADING' },
          { type: 'alias', name: 'NORTHGATE HOLDINGS (INVENTED)' },
        ],
      }),
      // 31/02 is no day, so the designation date is left out rather than the list refused.
      expect.objectContaining({ id: 'TST0104', designatedOn: null }),
      expect.objectContaining({
        id: 'TST0105',
        kind: 'ship',
        names: [
          { type: 'primary', name: 'MV INVENTED STAR' },
          { type: 'alias', name: 'INVENTED STAR' },
        ],
      }),
    ]);
    expect(JSON.stringify(designations)).not.toMatch(/Invented Street|quotes|نورثغيت/);
  });

  it('refuses a file with no report date, no header, a short row or an unknown type', () => {
    const [, header = '', ...rest] = fixture.replace(/^\uFEFF/, '').split(/\r?\n/);
    const lines = [header, ...rest].join('\n');
    expect(csvToList(`Report Date: 01-Dec-2026\n${lines}`).designations).toHaveLength(5);
    expect(() => csvToList(lines)).toThrow(Refused);
    expect(() => csvToList('Report Date: 01-Dec-2026\r\nsomething else\r\n')).toThrow(Refused);
    expect(() => csvToList(`${fixture}01/12/2026,TST0999\r\n`)).toThrow(Refused);
    expect(() => csvToList(fixture.replace(',Ship,', ',Aircraft,'))).toThrow(Refused);
  });
});

describe('checkList with the CSV', () => {
  it('turns it into one row per name, normalised as the matcher does', () => {
    const checked = checkList(fixture, null, 1);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.publishedOn).toBe('2026-12-01');
    expect(checked.rows).toHaveLength(10);
    expect(checked.rows.map((row) => row.normalised_name)).toContain('northgate invented holdings');
    expect(checked.rows.find((row) => row.designation_id === 'TST0103')).toMatchObject({
      entry_kind: 'entity',
      dates_of_birth: [],
      country: null,
    });
  });

  it('refuses a CSV that is too small to be the whole list', () => {
    expect(checkList(fixture, null)).toEqual({ ok: false, failure: 'list_too_small' });
  });
});

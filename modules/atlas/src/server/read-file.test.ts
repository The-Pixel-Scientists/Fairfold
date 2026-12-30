// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { grantRow } from './grant-row.ts';
import { csvReader, jsonReader, UnreadableFile, type GrantReader } from './read-file.ts';

const readAll = (reader: GrantReader, pieces: readonly string[]) => [
  ...pieces.flatMap((piece) => reader.push(piece)),
  ...reader.end(),
];

/** The file read whole, in single characters and cut in two at every place, which must all agree. */
function everyWay(make: () => GrantReader, file: string): unknown[] {
  const whole = readAll(make(), [file]);
  expect(readAll(make(), Array.from(file))).toEqual(whole);
  for (let cut = 1; cut < file.length; cut += 1) {
    expect(readAll(make(), [file.slice(0, cut), file.slice(cut)]), `cut at ${String(cut)}`).toEqual(
      whole,
    );
  }
  return whole;
}

const GRANTS = [
  { id: 'a', title: 'A "quoted" \\ title with ] and }', nested: { list: [1, [2, { x: '[' }]] } },
  { id: 'b', title: '\u00e9\u{1f3a8}' },
];

describe('jsonReader', () => {
  it('reads a package, wherever the pieces fall', () => {
    const file = JSON.stringify(
      { version: '1.4', meta: { grants: [{ id: 'not a grant' }] }, grants: GRANTS, after: [1] },
      null,
      1,
    );
    expect(everyWay(jsonReader, file)).toEqual(GRANTS);
  });

  it('reads a bare list, and one with nothing in it', () => {
    expect(everyWay(jsonReader, `\uFEFF ${JSON.stringify(GRANTS)}\n`)).toEqual(GRANTS);
    expect(readAll(jsonReader(), ['{"grants": []}'])).toEqual([]);
  });

  it.each([
    ['cut short', '{"grants": [{"id": "a"}, {"id": '],
    ['cut between grants', '{"grants": [{"id": "a"},'],
    ['a web page', '<html><body>Sorry</body></html>'],
    ['no list of grants', '{"data": [{"id": "a"}]}'],
    ['a broken grant', '{"grants": [{"id": a}]}'],
    ['nothing', ''],
  ])('refuses a file that is %s', (_, file) => {
    expect(() => readAll(jsonReader(), [file])).toThrow(UnreadableFile);
  });

  it('refuses a grant that never ends before it fills the memory', () => {
    const reader = jsonReader();
    reader.push('{"grants": [{"id": "');
    expect(() => {
      for (let piece = 0; piece < 40; piece += 1) reader.push('x'.repeat(64 * 1024));
    }).toThrow(UnreadableFile);
  });
});

const TITLES =
  'Identifier,Title,Currency,Amount Awarded,Award Date,Recipient Org:Name,Recipient Org:Postal Code,Funding Org:Identifier,Funding Org:Name,Beneficiary Location:0:Geographic Code';

describe('csvReader', () => {
  it("reads 360Giving's columns into the same grant a JSON file gives", () => {
    const file = `\uFEFF${TITLES}\r\n"a","Club, ""new""\nroom",GBP,"1,000.50",2026-05-01,Trust,NE1 7RU,GB-CHC-1,Foundation,W06000015\r\n\r\nb,Second,GBP,20,2026-06-01,Trust,LS1 4AP,GB-CHC-1,Foundation,\r\n`;
    const rows = everyWay(csvReader, file).map((item) => grantRow(item).row);
    expect(rows).toMatchObject([
      {
        grant_ref: 'a',
        title: 'Club, "new" room',
        amount_minor: 100_050,
        region_code: 'W92000004',
        placed_by: 'delivery',
        funder_ref: 'GB-CHC-1',
      },
      { grant_ref: 'b', amount_minor: 2000, region_code: 'E12000003', placed_by: 'recipient' },
    ]);
  });

  it('reads rows that end with a carriage return alone, as an older Mac wrote them', () => {
    const file = `${TITLES}\ra,"Club\rroom",GBP,10,2026-05-01,Trust,NE1 7RU,GB-CHC-1,Foundation,\r\rb,Second,GBP,20,2026-06-01,Trust,LS1 4AP,GB-CHC-1,Foundation,\r`;
    const rows = everyWay(csvReader, file).map((item) => grantRow(item).row);
    expect(rows).toMatchObject([
      { grant_ref: 'a', amount_minor: 1000 },
      { grant_ref: 'b', amount_minor: 2000 },
    ]);
  });

  it('refuses a file with other columns, one that stops inside a quote, a line of commas and an empty one', () => {
    const commas = `${TITLES}\n${','.repeat(6000)}`;
    for (const file of ['Name,Amount\nx,1\n', `${TITLES}\n"a","never closed`, commas, '']) {
      expect(() => readAll(csvReader(), [file]), file.slice(0, 80)).toThrow(UnreadableFile);
    }
  });
});

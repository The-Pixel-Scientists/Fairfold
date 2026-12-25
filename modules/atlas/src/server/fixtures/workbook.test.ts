// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Builds a small Excel workbook for tests. Not part of the server.

import { crc32, deflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

/** A zip archive of these files, as Excel makes one. */
export function zipOf(files: Readonly<Record<string, string>>, flags = 0): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const packed = deflateRawSync(raw);
    // Version needed, flags, method, time, date, checksum, both sizes, name and extra lengths.
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(flags, 2);
    fields.writeUInt16LE(8, 4);
    fields.writeUInt32LE(crc32(raw), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(raw.length, 18);
    fields.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([
      Buffer.from('504b0304', 'hex'),
      fields,
      Buffer.from(name),
      packed,
    ]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(
      Buffer.concat([Buffer.from('504b01021400', 'hex'), fields, tail, Buffer.from(name)]),
    );
    locals.push(local);
    offset += local.length;
  }
  const entries = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(locals.length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, entries, end]);
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
/** A worksheet with these rows in it. */
export const sheet = (rows: string) =>
  `${HEAD}<worksheet xmlns="x"><cols><col min="1" max="3"/></cols><sheetData>${rows}</sheetData></worksheet>`;
const words = (list: readonly string[]) =>
  `${HEAD}<sst count="1">${list.map((each) => `<si>${each}</si>`).join('')}</sst>`;

/** An Excel workbook of these sheets, whose cells share these words. */
export const workbook = (
  sheets: readonly string[],
  shared: readonly string[],
  { properties = '', flags = 0 } = {},
) =>
  zipOf(
    {
      '[Content_Types].xml': `${HEAD}<Types/>`,
      'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships>${sheets
        .map(
          (_, at) => `<Relationship Id="rId${String(at)}" Target="worksheets/s${String(at)}.xml"/>`,
        )
        .join('')}</Relationships>`,
      'xl/workbook.xml': `${HEAD}<workbook><workbookPr ${properties}/><sheets>${sheets
        .map(
          (_, at) =>
            `<sheet name="S${String(at)}" sheetId="${String(at + 1)}" r:id="rId${String(at)}"/>`,
        )
        .join('')}</sheets></workbook>`,
      'xl/sharedStrings.xml': words(shared),
      ...Object.fromEntries(sheets.map((each, at) => [`xl/worksheets/s${String(at)}.xml`, each])),
    },
    flags,
  );

/** A sheet with a row for each of these, every value written as words. */
export const sheetOf = (rows: readonly (readonly string[])[]): string =>
  sheet(
    rows
      .map(
        (row) =>
          `<row>${row.map((value) => `<c t="inlineStr"><is><t>${value.replaceAll('&', '&amp;')}</t></is></c>`).join('')}</row>`,
      )
      .join(''),
  );

describe('workbook', () => {
  it('starts with a file and ends with the directory', () => {
    const bytes = workbook([sheetOf([['Identifier']])], []);
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.readUInt32LE(bytes.length - 22)).toBe(0x06054b50);
  });
});

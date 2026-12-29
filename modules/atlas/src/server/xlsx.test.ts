// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { sheet, workbook, zipOf } from './fixtures/workbook.test.ts';
import { grantRow } from './grant-row.ts';
import { UnreadableFile } from './read-file.ts';
import { workbookGrants } from './xlsx.ts';
import { zipFiles } from './zip.ts';

const SHARED = [
  ...['Identifier', 'Title', 'Currency', 'Amount Awarded', 'Award Date'],
  ...['Recipient Org:Name', 'Funding Org:Identifier', 'Funding Org:Name'],
].map((title) => `<t>${title}</t>`);
const TITLES = `<row r="1">${SHARED.map((_, at) => `<c r="${'ABCDEFGH'.charAt(at)}1" t="s"><v>${String(at)}</v></c>`).join('')}</row>`;

const read = async (bytes: Buffer) => {
  const grants: unknown[] = [];
  for await (const some of workbookGrants(bytes)) grants.push(...some);
  return grants.map((grant) => grantRow(grant).row);
};

describe('a workbook of grants', () => {
  it("is read from the sheet with 360Giving's titles, whatever kind of cell each value is in", async () => {
    const shared = [
      ...SHARED,
      '<r><rPr><b/></rPr><t xml:space="preserve">Rent &amp; </t></r><r><t>heat &#163;</t></r><rPh sb="0"><t>no</t></rPh>',
    ];
    const grants = sheet(
      `${TITLES}<row r="2"/><row r="3"><c r="A3" t="inlineStr"><is><t>a</t></is></c><c r="B3" t="s"><v>8</v></c><c r="C3" t="str"><f>"GBP"</f><v>GBP</v></c><c r="D3"><v>1000.5</v></c><c r="E3" s="4"><v>46143</v></c><c r="G3" t="inlineStr"><is><t>GB-CHC-1</t></is></c><c r="H3" t="inlineStr"><is><t>Fund</t></is></c></row>` +
        // Written with a prefix, without references, with an amount in E notation and the day as words.
        `<x:row><x:c t="inlineStr"><x:is><x:t>b</x:t></x:is></x:c><x:c t="e"><x:v>#N/A</x:v></x:c><x:c t="inlineStr"><x:is><x:t><![CDATA[GBP]]></x:t></x:is></x:c><x:c><x:v>1.2E4</x:v></x:c><x:c t="inlineStr"><x:is><x:t>2026-05-02</x:t></x:is></x:c><x:c/><x:c t="inlineStr"><x:is><x:t>GB-CHC-1</x:t></x:is></x:c><x:c t="inlineStr"><x:is><x:t>Fund</x:t></x:is></x:c></x:row>`,
    );
    const about = sheet(
      '<row r="1"><c r="A1" t="inlineStr"><is><t>About this data</t></is></c></row>',
    );
    expect(await read(workbook([about, grants, about], shared))).toMatchObject([
      {
        grant_ref: 'a',
        title: 'Rent & heat £',
        amount_minor: 100_050,
        awarded_on: '2026-05-01',
        recipient_name: null,
        funder_ref: 'GB-CHC-1',
      },
      { grant_ref: 'b', title: null, amount_minor: 1_200_000, awarded_on: '2026-05-02' },
    ]);
  });

  it('counts days from 1904 where the workbook says so', async () => {
    const row = `<row><c t="inlineStr"><is><t>a</t></is></c><c/><c t="inlineStr"><is><t>GBP</t></is></c><c><v>5</v></c><c><v>44681.75</v></c><c/><c t="inlineStr"><is><t>F</t></is></c><c t="inlineStr"><is><t>Fund</t></is></c></row>`;
    const file = workbook([sheet(TITLES + row)], SHARED, { properties: 'date1904="1"' });
    expect(await read(file)).toMatchObject([{ awarded_on: '2026-05-01' }]);
  });

  it('reads a sheet the workbook lists twice as it reads it listed once', async () => {
    const row = `<row><c t="inlineStr"><is><t>a</t></is></c><c/><c t="inlineStr"><is><t>GBP</t></is></c><c><v>5</v></c><c t="inlineStr"><is><t>2026-05-01</t></is></c><c/><c t="inlineStr"><is><t>F</t></is></c><c t="inlineStr"><is><t>Fund</t></is></c></row>`;
    const once = workbook([sheet('<row/>'), sheet(TITLES + row)], SHARED);
    const twice = zipOf({
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId0" Target="worksheets/s0.xml"/><Relationship Id="rId1" Target="worksheets/s1.xml"/></Relationships>',
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="A" r:id="rId0"/><sheet name="B" r:id="rId0"/><sheet name="C" r:id="rId1"/></sheets></workbook>',
      'xl/worksheets/s0.xml': sheet('<row/>'),
      'xl/worksheets/s1.xml': sheet(TITLES + row),
      'xl/sharedStrings.xml': `<sst>${SHARED.map((each) => `<si>${each}</si>`).join('')}</sst>`,
    });
    expect(await read(twice)).toEqual(await read(once));
    expect(await read(twice)).toHaveLength(1);
  });

  it('holds the files of one archive to what they may unpack to between them', async () => {
    const files = zipFiles(zipOf({ 'a.xml': 'x'.repeat(600) }), 1000);
    const size = async () => {
      let length = 0;
      for await (const text of files.get('a.xml')?.text(1000) ?? []) length += text.length;
      return length;
    };
    expect(await size()).toBe(600);
    await expect(size()).rejects.toThrow(UnreadableFile);
  });

  it('is refused where it is not one, stops part way, is locked or has no such sheet', async () => {
    const good = workbook([sheet(TITLES)], SHARED);
    expect(await read(good)).toEqual([]);
    const bomb = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa">]><worksheet>&a;</worksheet>';
    const bad: readonly (readonly [string, Buffer])[] = [
      ['a web page', Buffer.from('<html><body>Sorry</body></html>')],
      ['nothing', Buffer.alloc(0)],
      ['cut short', good.subarray(0, good.length - 40)],
      ['cut at the start', good.subarray(40)],
      ['locked', workbook([sheet(TITLES)], SHARED, { flags: 1 })],
      ['other columns', workbook([sheet('<row><c><v>1</v></c></row>')], SHARED)],
      ['no sheets', workbook([], SHARED)],
      ['a sheet that never closes', workbook([`<worksheet><sheetData>${TITLES}`], SHARED)],
      ['words of its own', workbook([bomb], SHARED)],
      ['not a workbook', zipOf({ 'word/document.xml': '<document/>' })],
    ];
    for (const [what, file] of bad) {
      await expect(read(file), what).rejects.toThrow(UnreadableFile);
    }
  });
});

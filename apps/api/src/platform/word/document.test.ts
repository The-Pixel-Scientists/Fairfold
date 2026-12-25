// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { zipFiles } from '../../../../../modules/atlas/src/server/zip.ts';
import { wordDocument, type WordBlock } from './document.ts';

const made = { language: 'en-GB', madeAt: '2026-12-25T06:00:00.000Z' };

function parts(blocks: readonly WordBlock[], title = 'A title') {
  const files = zipFiles(wordDocument({ title, blocks }, made));
  const read = async (name: string) => {
    let text = '';
    for await (const piece of files.get(name)?.text(1_000_000) ?? []) text += piece;
    return text;
  };
  return { names: [...files.keys()], read };
}

describe('wordDocument', () => {
  it('holds the parts Word looks for, and no others', async () => {
    const { names, read } = parts([]);
    expect(names.toSorted()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/footer1.xml',
      'word/styles.xml',
    ]);
    expect(await read('docProps/core.xml')).toContain('<dc:title>A title</dc:title>');
    // Every relationship is to a part inside the file: nothing is loaded from anywhere.
    expect(await read('word/_rels/document.xml.rels')).not.toContain('TargetMode');
  });

  it('marks headings by level and a table by its first row, for a screen reader', async () => {
    const { read } = parts([
      { type: 'heading', level: 2, text: 'Hours' },
      { type: 'table', columns: ['Day', 'Minutes'], widths: [1, 2], rows: [['Monday', '90']] },
    ]);
    const body = await read('word/document.xml');
    expect(body).toContain(
      '<w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t xml:space="preserve">Hours',
    );
    expect(body.match(/<w:tblHeader\/>/g)).toHaveLength(1);
    expect(body.match(/<w:tr>/g)).toHaveLength(2);
    expect(body).toContain('<w:gridCol w:w="3212"/><w:gridCol w:w="6425"/>');
  });

  it('keeps what someone typed as text, whatever it looks like', async () => {
    const typed = `</w:t><w:t> & "quotes"\u0000\u0007\nnext\tline 😀`;
    const { read } = parts([{ type: 'paragraph', text: typed }], typed);
    const body = await read('word/document.xml');
    expect(body).toContain('&lt;/w:t&gt;&lt;w:t&gt; &amp; &quot;quotes&quot;</w:t><w:br/>');
    expect(body).toContain('next\tline 😀');
    expect(body).not.toContain('\u0000');
    expect(body).not.toContain('\u0007');
  });
});

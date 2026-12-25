// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { exampleDocument } from './example.ts';
import { sniffFileType } from './sniff.ts';

const text = (name: string) => String.fromCharCode(...exampleDocument(name));
/** What a page's strings say, a line each. */
const said = (pdf: string) =>
  [...pdf.matchAll(/<([0-9a-f]+)> Tj/g)].map(([, hex = '']) =>
    (hex.match(/../g) ?? [])
      .map((byte) => String.fromCharCode(parseInt(byte, 16)))
      .join('')
      .replaceAll('\x92', '’')
      .replaceAll('\x96', '–'),
  );

describe('exampleDocument', () => {
  it('is a PDF whose table says where each object is', () => {
    const pdf = text('Safeguarding policy, reviewed.pdf');
    expect(sniffFileType(exampleDocument('Safeguarding policy, reviewed.pdf'))).toBe(
      'application/pdf',
    );
    const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(pdf)?.[1]);
    expect(pdf.slice(table, table + 5)).toBe('xref\n');
    const offsets = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map(([, at]) => Number(at));
    expect(offsets).toHaveLength(7);
    offsets.forEach((at, index) => {
      expect(pdf.slice(at).startsWith(`${String(index + 1)} 0 obj\n`)).toBe(true);
    });
    const [, length, content] = /\/Length (\d+) >>\nstream\n(.*?)\nendstream/s.exec(pdf) ?? [];
    expect(content).toHaveLength(Number(length));
  });

  it('has the file’s name at the top, and says it is an example', () => {
    const lines = said(text('Accounts and trustees’ report – independently examined.pdf'));
    expect(lines.slice(0, 2).join(' ')).toBe(
      'Accounts and trustees’ report – independently examined',
    );
    expect(lines.join(' ')).toContain('This is an example document from the Fairfold demo.');
  });

  it('is the same bytes each time for one name, and others for another', () => {
    expect(text('Risk register.pdf')).toBe(text('Risk register.pdf'));
    expect(text('Risk register.pdf')).not.toBe(text('Budget.pdf'));
  });

  it('writes nothing of a name but what its font can show', () => {
    const pdf = text(`) Tj ET (${'x'.repeat(90)} \u{1F600} 会計.pdf`);
    expect(pdf).toMatch(/^[\x20-\x7e\n]*$/);
    expect(pdf).not.toContain(') Tj ET (');
    expect(said(pdf).join(' ')).toContain('? ??');
  });
});

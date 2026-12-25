// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The PDFs: the one-page certificate, and which typeface a name is set in.
// Every name is invented.

import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import type { DocumentModel } from './model.ts';
import { renderCertificate, renderPdfBytes, type CertificatePage } from './pdf.ts';

const page: CertificatePage = {
  title: 'Certificate of membership',
  organisation: 'Northfield Foundation',
  logo: null,
  name: 'Siân Ŵyn-Okafor',
  statement: 'is a member of Northfield Foundation',
  words: 'Our members share what they learn.',
  facts: [
    { term: 'Grade', value: 'Fellow' },
    { term: 'Runs to', value: '31 March 2027' },
  ],
  signer: 'Bronwen Achebe, Chair',
  made: 'Made on 25 December 2026',
};
const made = new Date('2026-12-25T12:00:00Z');
const text = (pdf: Uint8Array | null) => Buffer.from(pdf ?? []).toString('latin1');
const pages = (pdf: Uint8Array | null) => /\/Type \/Pages\s*\/Count (\d+)/.exec(text(pdf))?.[1];

/** The typefaces the PDF carries, each a subset with six letters before its name. */
const faces = (pdf: Uint8Array | null) =>
  [
    ...new Set([...text(pdf).matchAll(/\/FontName \/[A-Z]{6}\+([\w-]+)/g)].map(([, face]) => face)),
  ].sort();
const regular = 'AtkinsonHyperlegibleNext-Regular';

describe('a certificate', () => {
  it('is one tagged landscape page with its title, and a logo that says whose it is', async () => {
    const logo = await readFile(
      new URL(
        '../../../../../../packages/db/seed/scenarios/demo/hollinsea-logo.png',
        import.meta.url,
      ),
    );
    const pdf = text(await renderCertificate({ ...page, logo }, made));
    expect(pdf.startsWith('%PDF-1.7')).toBe(true);
    expect(pdf).toContain('/MediaBox [0 0 841.89 595.28]');
    expect(pdf).toContain('/Marked true');
    expect(pdf).toMatch(/\/S \/Figure[\s\S]*?\/Alt \(Northfield Foundation logo\)/);
    expect(pages(await renderCertificate(page, made))).toBe('1');
  });

  it('keeps the longest names and words to one page', async () => {
    const long = 'Federation of Community Organisations and Volunteers of the Coast '.repeat(4);
    const pdf = await renderCertificate(
      {
        ...page,
        name: long.slice(0, 200),
        statement: `is a member of ${long.slice(0, 200)}`,
        words: long.repeat(2).slice(0, 300),
        signer: long.slice(0, 120),
        facts: ['a', 'b', 'c', 'd', 'e'].map((term) => ({ term, value: long.slice(0, 80) })),
      },
      made,
    );
    expect(pages(pdf)).toBe('1');
  });

  it.each(['Ọlábísí Adébáyọ̀', 'Chịnụa Okafor', 'Nguyễn Thị Hằng', 'Ελένη Παππά', 'Олена Ґудзь'])(
    'sets the name %s, whose letters the usual typeface lacks',
    async (name) => {
      const pdf = await renderCertificate({ ...page, name }, made);
      expect(faces(pdf)).toEqual(['AtkinsonHyperlegibleNext-Bold', regular, 'NotoSans-Bold']);
      expect(pages(pdf)).toBe('1');
    },
  );

  it('is not made with a letter missing from a name', async () => {
    expect(await renderCertificate({ ...page, name: '王芳' }, made)).toBeNull();
  });
});

describe('a document', () => {
  const model = (name: string): DocumentModel => ({
    title: 'Board pack',
    sections: [
      {
        heading: 'Who is coming',
        blocks: [
          { type: 'heading', level: 3, text: 'Trustees' },
          { type: 'paragraph', text: `The chair is ${name}.` },
          { type: 'list', ordered: false, items: [name, 'Siân Ŵyn-Okafor'] },
          { type: 'table', header: ['Name', 'Role'], rows: [[name, 'Chair']] },
        ],
      },
    ],
  });

  it('keeps to the usual typeface for a name it has every letter of', async () => {
    expect(faces(await renderPdfBytes(model('Łucja Ștefan'), made))).toEqual([
      'AtkinsonHyperlegibleNext-Bold',
      regular,
    ]);
  });

  it('sets only the text that needs it in the wider one', async () => {
    expect(faces(await renderPdfBytes(model('Ọlábísí Adébáyọ̀'), made))).toEqual([
      'AtkinsonHyperlegibleNext-Bold',
      regular,
      'NotoSans-Regular',
    ]);
  });

  it('is still made when no typeface here has a letter of it', async () => {
    expect(faces(await renderPdfBytes(model('王芳'), made))).not.toContain('NotoSans-Regular');
  });
});

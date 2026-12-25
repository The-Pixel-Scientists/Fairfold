// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one-page certificate. Every name is invented.

import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { renderCertificate, type CertificatePage } from './pdf.ts';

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

  it('is not made with a letter missing from a name', async () => {
    expect(await renderCertificate({ ...page, name: 'Олена' }, made)).toBeNull();
  });
});

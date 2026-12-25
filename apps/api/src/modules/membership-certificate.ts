// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A certificate of membership as a PDF (ADR 0078): the membership module
// says what is on it, and this puts it under the organisation's name and
// logo. Made on request and never stored, so nothing outlives the response.

import { funderFormats } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';
import type { MembershipDependencies } from '@pixel-scientists/membership/server';

import { renderCertificate } from '../platform/documents/generate/pdf.ts';

type Tables = {
  'app.tenant': { name: string };
  'app.tenant_theme': { logo: Uint8Array | null; logo_type: string | null };
};

export const certificatePdf =
  (now: () => Date): MembershipDependencies['certificatePdf'] =>
  async (tx, certificate) => {
    const db = tx.$extendTables<Tables>();
    const { name: organisation } = await db
      .selectFrom('app.tenant')
      .select('name')
      .executeTakeFirstOrThrow();
    // The PDF library reads PNG. A WebP logo is left out, and the name stands alone.
    const theme = await db
      .selectFrom('app.tenant_theme')
      .select('logo')
      .where('logo_type', '=', 'image/png')
      .executeTakeFirst();
    const country = await funderFormats(tx);
    const day = (date: string) => formatDay(date, undefined, country);
    const { name, grade, number, postNominals, joinedOn, endsOn, words, signer, madeOn } =
      certificate;
    const body = await renderCertificate(
      {
        title: 'Certificate of membership',
        organisation,
        logo: theme?.logo ?? null,
        name,
        statement: `is a member of ${organisation}`,
        words,
        facts: [
          { term: 'Grade', value: grade },
          { term: 'Member number', value: number ?? '' },
          { term: 'Member since', value: joinedOn === null ? '' : day(joinedOn) },
          { term: 'Letters after their name', value: postNominals },
          { term: 'Runs to', value: endsOn === null ? 'For life' : day(endsOn) },
        ].filter(({ value }) => value !== ''),
        signer,
        made: `Made on ${day(madeOn)}`,
      },
      now(),
    );
    return (
      body && {
        type: 'application/pdf',
        body,
        // Fixed words: the file's name says nothing about anyone.
        headers: { 'Content-Disposition': 'attachment; filename="membership-certificate.pdf"' },
      }
    );
  };

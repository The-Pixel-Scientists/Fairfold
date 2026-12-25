// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Downloading a subject access export as a Word document (readable.ts). It is
// made from the export's own file each time it is asked for, so there is one
// copy to expire and one to erase. Whoever may download the file may have the
// document, and the file service writes the same event for either.

import { text } from 'node:stream/consumers';
import { Readable } from 'node:stream';

import { funderFormats } from '@pixel-scientists/db';
import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  subjectAccessExportSchema,
  type readSubjectAccessDocument,
} from '@pixel-scientists/domain/platform/subject-access';

import type { Handler } from '../../routes/register.ts';
import { contentDisposition, ownOutput } from '../files/index.ts';
import { wordDocument, WORD_TYPE } from '../word/document.ts';
import { readableBlocks } from './readable.ts';

type Tables = { 'app.tenant': { name: string; timezone: string } };

export const readSubjectAccessDocumentHandler: Handler<typeof readSubjectAccessDocument> = async (
  asked,
) => {
  const { tx, context, input } = asked;
  await ownOutput(asked, input.params.fileId, 'subject_access');
  const file = await context.files.sendOutput(input.params.fileId);
  // Withheld by a later scan: the file service answers once the transaction is kept.
  if ((file as typeof file | undefined) === undefined) return undefined as never;

  const held = subjectAccessExportSchema.parse(JSON.parse(await text(file.body)));
  const tenant = await tx
    .$extendTables<Tables>()
    .selectFrom('app.tenant')
    .select(['name', 'timezone'])
    .executeTakeFirstOrThrow();
  const document = readableBlocks(held, {
    funder: tenant.name,
    timeZone: tenant.timezone,
    formats: await funderFormats(tx),
  });
  const bytes = wordDocument(document, { language: LANGUAGE, madeAt: held.createdAt });
  return {
    type: WORD_TYPE,
    body: Readable.from(bytes),
    headers: {
      ...file.headers,
      'content-disposition': contentDisposition('personal-data.docx'),
      'content-length': String(bytes.length),
    },
  };
};

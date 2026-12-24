// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A file any accounts package can import (ADR 0088). The organisation keeps
// a list of its package's codes here to choose from, because nothing can be
// read from the package. A member makes a file of what is ready, imports it
// and says that it went in. Until they do, the whole file can be taken back
// and everything in it is ready again.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { accountsKinds, accountsPickSchema, type AccountsKind } from './accounts-link.ts';
import {
  accountCodeSchema,
  dateSchema,
  day,
  line,
  onceEach,
  packageIdSchema,
  pageSchema,
  timestampSchema,
} from './fields.ts';
import { financeMessages, says } from './messages.ts';

export const MAX_CODES = 3000;
export const MAX_BANKS = 100;
export const MAX_CODE_CATEGORIES = 6;
/** The most records one file holds. The oldest go first, and another file takes the rest. */
export const MAX_FILE_RECORDS = 500;
export const FILES_PAGE_SIZE = 25;
/** How many of its lines a file's page shows. */
export const FILE_LINES_SHOWN = 20;

const codeSchema = z.strictObject({
  code: accountCodeSchema,
  name: line(200, financeMessages.fileCodeName),
});

export type FileCode = z.infer<typeof codeSchema>;

export const accountsCodesSchema = z
  .strictObject({
    /** The currency the accounts are kept in. A journal has no rate of its own. */
    currency: currencySchema,
    accounts: z
      .array(codeSchema)
      .min(1, says(financeMessages.fileCodes))
      .max(MAX_CODES, says(financeMessages.fileCodes)),
    banks: z.array(codeSchema).max(MAX_BANKS, says(financeMessages.fileBanks)),
    categories: z
      .array(
        z.strictObject({
          /** Null for a new one. */
          id: packageIdSchema.nullable(),
          name: line(100, financeMessages.fileCategoryName),
          options: z.array(codeSchema).max(MAX_CODES, says(financeMessages.fileCodes)),
        }),
      )
      .max(MAX_CODE_CATEGORIES, says(financeMessages.fileCategories)),
  })
  .superRefine(({ accounts, banks, categories }, ctx) => {
    const codes = (list: readonly FileCode[], ...path: (string | number)[]) => {
      onceEach(
        ctx,
        list,
        (index) => [...path, index, 'code'],
        ({ code }) => code.toLowerCase(),
        financeMessages.fileCodeTwice,
      );
    };
    codes(accounts, 'accounts');
    codes(banks, 'banks');
    categories.forEach(({ options }, at) => {
      codes(options, 'categories', at, 'options');
    });
    onceEach(
      ctx,
      categories,
      (index) => ['categories', index, 'name'],
      ({ name }) => name.toLowerCase(),
      financeMessages.fileCategoryTwice,
    );
  });

export type AccountsCodes = z.infer<typeof accountsCodesSchema>;

export const accountsFileStatuses = {
  made: 'Made, not marked as imported',
  imported: 'Imported',
  taken_back: 'Taken back',
} as const;

export type AccountsFileStatus = keyof typeof accountsFileStatuses;

const fileStatus = z.enum(
  Object.keys(accountsFileStatuses) as [AccountsFileStatus, ...AccountsFileStatus[]],
);

export const accountsFileSchema = z.object({
  id: idSchema,
  /** Counted from 1, so people can say which one they mean. */
  number: z.int(),
  status: fileStatus,
  records: z.int(),
  /** What its debits come to, and its credits. */
  totalMinor: z.int(),
  currency: currencySchema,
  firstOn: dateSchema,
  lastOn: dateSchema,
  madeAt: timestampSchema,
  madeBy: z.string().nullable(),
  /** When it was said to be imported or taken back. */
  settledAt: timestampSchema.nullable(),
  settledBy: z.string().nullable(),
});

export type AccountsFile = z.infer<typeof accountsFileSchema>;

export const accountsFileDetailSchema = accountsFileSchema.extend({
  /** What is in it, by kind. Empty once it is taken back. */
  kinds: z.array(
    z.object({
      kind: z.enum(Object.keys(accountsKinds) as [AccountsKind, ...AccountsKind[]]),
      records: z.int(),
      totalMinor: z.int(),
    }),
  ),
  /** Records whose payee has been erased, so the file names nobody for them. */
  unnamed: z.int(),
  filename: z.string(),
  /** The file as the layout has it now: its headings, its first lines and how many there are. */
  headings: z.array(z.string()),
  rows: z.array(z.array(z.string())),
  lines: z.int(),
});

export type AccountsFileDetail = z.infer<typeof accountsFileDetailSchema>;

export const accountsFileListSchema = z.object({
  files: z.array(accountsFileSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type AccountsFileList = z.infer<typeof accountsFileListSchema>;

export const accountsFileQuerySchema = z.strictObject({ page: pageSchema });

export type AccountsFileQuery = z.output<typeof accountsFileQuerySchema>;

/** Everything ready that is dated up to a day, or the records chosen. One of the two. */
export const accountsFileInputSchema = z
  .strictObject({
    upTo: day(financeMessages.fileUpTo).nullable(),
    records: z
      .array(accountsPickSchema)
      .min(1, says(financeMessages.fileRecords))
      .max(MAX_FILE_RECORDS, says(financeMessages.fileRecords))
      .nullable(),
  })
  .refine(({ upTo, records }) => (upTo === null) !== (records === null), {
    ...says(financeMessages.fileUpTo),
    path: ['upTo'],
  });

export type AccountsFileInput = z.infer<typeof accountsFileInputSchema>;

export const accountsFileTextSchema = z.object({ filename: z.string(), text: z.string() });

export type AccountsFileText = z.infer<typeof accountsFileTextSchema>;

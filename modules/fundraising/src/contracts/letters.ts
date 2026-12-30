// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Thank-yous. A person chooses who to thank and how: an email the service
// sends for them, a letter they print, or a note that they thanked the
// donor some other way. The wording starts from one of the organisation's
// own letters, and what was sent is kept.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { staffSchema, supporterNameSchema } from './gifts.ts';
import { fundraisingMessages, says } from './messages.ts';
import {
  choice,
  dateSchema,
  KEY_PATTERN,
  line,
  pageSchema,
  paragraphs,
  searchSchema,
  timestampSchema,
} from './schemas.ts';

export const THANKS_PAGE_SIZE = 25;
export const MAX_THANKED = 100;
export const MAX_LETTER_GIFTS = 200;

export const letterWays = ['email', 'print', 'noted'] as const;

export type LetterWay = (typeof letterWays)[number];

export const letterWayLabels: Readonly<Record<LetterWay, string>> = {
  email: 'Email',
  print: 'Printed letter',
  noted: 'Thanked another way',
};

export const letterStatuses = ['waiting', 'sent', 'skipped', 'failed', 'printed', 'noted'] as const;

export type LetterStatus = (typeof letterStatuses)[number];

export const letterStatusLabels: Readonly<Record<LetterStatus, string>> = {
  waiting: 'Sending',
  sent: 'Sent',
  skipped: 'Cannot be emailed',
  failed: 'Email failed',
  printed: 'Printed',
  noted: 'Thanked',
};

const letter = {
  donorId: idSchema,
  giftIds: z
    .array(idSchema)
    .min(1, says(fundraisingMessages.thankGifts))
    .max(MAX_LETTER_GIFTS, says(fundraisingMessages.thankGifts)),
  /** Who an email goes to: the donor, or a contact at a donor that is an organisation. */
  personId: idSchema.nullable(),
  subject: line(200, fundraisingMessages.letterSubject).nullable(),
  body: paragraphs(8000).nullable(),
};

export const thankInputSchema = z
  .strictObject({
    way: choice(letterWays, fundraisingMessages.thankItems),
    templateKey: z.string().regex(KEY_PATTERN).nullable(),
    letters: z
      .array(z.strictObject(letter))
      .min(1, says(fundraisingMessages.thankItems))
      .max(MAX_THANKED, says(fundraisingMessages.thankItems)),
  })
  .superRefine(({ way, letters }, ctx) => {
    letters.forEach(({ personId, subject, body }, index) => {
      const problem =
        way === 'email' && personId === null
          ? (['personId', fundraisingMessages.thankPerson] as const)
          : way !== 'noted' && (body === null || body === '')
            ? (['body', fundraisingMessages.letterBody] as const)
            : way !== 'noted' && subject === null
              ? (['subject', fundraisingMessages.letterSubject] as const)
              : null;
      if (problem === null) return;
      ctx.addIssue({
        code: 'custom',
        path: ['letters', index, problem[0]],
        message: problem[1],
        params: says(problem[1]).params,
      });
    });
  });

export type ThankInput = z.infer<typeof thankInputSchema>;

export const thankedSchema = z.object({ letters: z.int(), gifts: z.int() });

/** One donor waiting to be thanked, with every gift they have not been thanked for. */
export const toThankSchema = z.object({
  donor: supporterNameSchema,
  /** Who the letter is to: a person's first name, or the organisation. */
  greeting: z.string(),
  gifts: z.array(
    z.object({
      id: idSchema,
      receivedOn: dateSchema,
      amountMinor: z.int(),
      currency: currencySchema,
      campaign: z.string().nullable(),
    }),
  ),
  /** The oldest gift is past the days set for a thank-you. */
  late: z.boolean(),
  /** Whether this is the first time they have given. */
  first: z.boolean(),
  /** Who can be emailed: the donor, or a donor organisation's contacts. */
  people: z.array(z.object({ id: idSchema, name: z.string() })),
});

export type ToThank = z.infer<typeof toThankSchema>;

export const thanksShows = ['all', 'late', 'first', 'email', 'print'] as const;

export type ThanksShow = (typeof thanksShows)[number];

export const thanksShowLabels: Readonly<Record<ThanksShow, string>> = {
  all: 'Everyone to thank',
  late: 'Late',
  first: 'Gave for the first time',
  email: 'Can be emailed',
  print: 'Cannot be emailed',
};

export const thanksQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(thanksShows).default('all'),
  donor: idSchema.optional(),
  page: pageSchema,
});

export type ThanksQuery = z.input<typeof thanksQuerySchema>;

/** The same with every default filled in. */
export type ThanksFilter = z.output<typeof thanksQuerySchema>;

export const thanksListSchema = z.object({
  donors: z.array(toThankSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  /** The organisation's name, as a letter signs it. */
  organisation: z.string(),
});

export type ThanksList = z.infer<typeof thanksListSchema>;

export const letterRowSchema = z.object({
  id: idSchema,
  donor: supporterNameSchema,
  way: z.enum(letterWays),
  status: z.enum(letterStatuses),
  subject: z.string().nullable(),
  sentOn: dateSchema,
  gifts: z.int(),
  /** A receipt, which was sent by itself when the payment was recorded. */
  receipt: z.boolean(),
  by: staffSchema,
});

export type LetterRow = z.infer<typeof letterRowSchema>;

export const letterSchema = letterRowSchema.extend({
  body: z.string().nullable(),
  person: z.string().nullable(),
  /** The gifts it thanks for, earliest first. */
  thankedFor: z.array(
    z.object({
      id: idSchema,
      receivedOn: dateSchema,
      amountMinor: z.int(),
      currency: currencySchema,
    }),
  ),
  createdAt: timestampSchema,
});

export type Letter = z.infer<typeof letterSchema>;

export const letterShows = ['all', 'failed', 'receipts'] as const;

export type LetterShow = (typeof letterShows)[number];

export const letterShowLabels: Readonly<Record<LetterShow, string>> = {
  all: 'Every thank-you and receipt',
  failed: 'Did not go, and still to thank',
  receipts: 'Receipts',
};

export const letterQuerySchema = z.strictObject({
  show: z.enum(letterShows).default('all'),
  donor: idSchema.optional(),
  page: pageSchema,
});

export type LetterQuery = z.input<typeof letterQuerySchema>;

/** The same with every default filled in. */
export type LetterFilter = z.output<typeof letterQuerySchema>;

export const letterListSchema = z.object({
  letters: z.array(letterRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type LetterList = z.infer<typeof letterListSchema>;

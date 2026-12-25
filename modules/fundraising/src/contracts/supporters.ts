// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Supporters are people and organisations on the shared record that have
// given, promised or been asked. There is no list of them of its own: who
// they are and how to reach them is kept in one place for every tool.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { askRowSchema } from './asks.ts';
import { declarationSchema } from './gift-aid.ts';
import { giftRowSchema, supporterNameSchema } from './gifts.ts';
import { legacyRowSchema } from './legacies.ts';
import { letterRowSchema } from './letters.ts';
import { promiseRowSchema } from './promises.ts';
import { allSchema, dateSchema, pageSchema, searchSchema } from './schemas.ts';

export const SUPPORTERS_PAGE_SIZE = 25;

/** Every figure is in the organisation's own currency; gifts in others are counted and not added up. */
export const supporterRowSchema = z.object({
  supporter: supporterNameSchema,
  gifts: z.int(),
  givenMinor: z.int(),
  /** Since the start of this financial year. */
  thisYearMinor: z.int(),
  lastGiftOn: dateSchema.nullable(),
  regular: z.boolean(),
  /** Has a declaration that still covers new gifts. */
  declared: z.boolean(),
  /**
   * May be asked by email. Null for an organisation, whose contacts are
   * each asked, and where nobody has said which purposes cover it.
   */
  mayEmail: z.boolean().nullable(),
});

export type SupporterRow = z.infer<typeof supporterRowSchema>;

export const supporterShows = [
  'all',
  'regular',
  'new',
  'lapsed',
  'undeclared',
  'organisations',
  'people',
] as const;

export type SupporterShow = (typeof supporterShows)[number];

export const supporterShowLabels: Readonly<Record<SupporterShow, string>> = {
  all: 'Every supporter',
  regular: 'Regular givers',
  new: 'Gave for the first time this year',
  lapsed: 'Lapsed',
  undeclared: 'People with no Gift Aid declaration',
  organisations: 'Organisations',
  people: 'People',
};

export const supporterSorts = ['given', 'recent', 'name'] as const;

export type SupporterSort = (typeof supporterSorts)[number];

export const supporterSortLabels: Readonly<Record<SupporterSort, string>> = {
  given: 'Most given',
  recent: 'Latest gift',
  name: 'Name',
};

export const supporterQuerySchema = z.strictObject({
  q: searchSchema,
  show: z.enum(supporterShows).default('all'),
  sort: z.enum(supporterSorts).default('given'),
  /** Only this person or organisation: nobody, when no fundraising record names them. */
  supporter: idSchema.optional(),
  page: pageSchema,
  all: allSchema,
});

export type SupporterQuery = z.input<typeof supporterQuerySchema>;

/** The same with every default filled in. */
export type SupporterFilter = z.output<typeof supporterQuerySchema>;

export const supporterListSchema = z.object({
  supporters: z.array(supporterRowSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
  currency: currencySchema,
  givenMinor: z.int(),
});

export type SupporterList = z.infer<typeof supporterListSchema>;

/** Whether someone may be asked for money, each way, for one of the organisation's purposes. */
export const contactChoiceSchema = z.object({
  personId: idSchema,
  name: z.string(),
  purpose: z.string(),
  email: z.boolean(),
  post: z.boolean(),
  phone: z.boolean(),
  sms: z.boolean(),
});

export type ContactChoice = z.infer<typeof contactChoiceSchema>;

export const supporterSchema = supporterRowSchema.extend({
  currency: currencySchema,
  firstGiftOn: dateSchema.nullable(),
  /** Each financial year with a gift in it, earliest first. */
  years: z.array(z.object({ startsOn: dateSchema, amountMinor: z.int(), gifts: z.int() })),
  /** The latest 10. */
  recentGifts: z.array(giftRowSchema),
  promises: z.array(promiseRowSchema),
  asks: z.array(askRowSchema),
  legacies: z.array(legacyRowSchema),
  declarations: z.array(declarationSchema),
  /** The latest 10. */
  letters: z.array(letterRowSchema),
  /** Null where no purpose has been chosen in settings, and empty where they have no contact. */
  contact: z.array(contactChoiceSchema).nullable(),
  /** Tax that a declaration would let the organisation claim on gifts already in. */
  undeclaredTaxMinor: z.int(),
});

export type Supporter = z.infer<typeof supporterSchema>;

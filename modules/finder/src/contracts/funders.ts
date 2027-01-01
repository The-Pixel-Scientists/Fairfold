// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funders the organisation might ask, the people it talks to there, and the
// funds they run. A fit check answers the organisation's own questions about
// a fund. Its score only counts the answers up: somebody decides what to do.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { bidSummarySchema } from './bid-parts.ts';
import { finderMessages, says } from './messages.ts';
import {
  choice,
  currencySchema,
  cursorSchema,
  dateSchema,
  line,
  memberSchema,
  minorSchema,
  missingRatesSchema,
  nameSchema,
  optionalLine,
  paragraphs,
  timestampSchema,
  webAddress,
} from './schemas.ts';

const count = z.int().min(0);

export const contactSeatSchema = z.strictObject({
  role: line(100, finderMessages.role),
  isMain: z.boolean(),
});
export type ContactSeat = z.infer<typeof contactSeatSchema>;

const email = z
  .string()
  .trim()
  .max(254)
  .refine((value) => /^[^\s@]+@[^\s@]+$/.test(value), says(finderMessages.email));

/** Somebody not on record yet. Their name and address go in the shared record, not here. */
export const newPersonSchema = z.strictObject({
  givenName: line(100, finderMessages.givenName),
  familyName: line(100, finderMessages.familyName),
  email,
});
export const contactInputSchema = z
  .strictObject({
    personId: idSchema.nullable(),
    newPerson: newPersonSchema.nullable(),
    ...contactSeatSchema.shape,
  })
  .refine(({ personId, newPerson }) => (personId === null) !== (newPerson === null), {
    ...says(finderMessages.person),
    path: ['personId'],
  });
export type ContactInput = z.infer<typeof contactInputSchema>;
export const contactSchema = z.strictObject({
  id: idSchema,
  personId: idSchema,
  /** Null for a person with no name on record. */
  name: z.string().nullable(),
  role: z.string(),
  isMain: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});
export type Contact = z.infer<typeof contactSchema>;

/** Where a fund is in its dates today. */
export const fundStates = ['all_year', 'open', 'closing', 'later', 'closed'] as const;
export type FundState = (typeof fundStates)[number];

/** What somebody decided after a fit check. */
export const fitDecisions = ['bid', 'wait', 'leave'] as const;
export type FitDecision = (typeof fitDecisions)[number];
export const fitAnswers = ['yes', 'partly', 'no', 'unsure'] as const;
export type FitAnswer = (typeof fitAnswers)[number];

const fitResultSchema = z.strictObject({
  /** What share of the weight said yes, out of 100, a partly counting half. Null where every answer is unsure. */
  score: z.int().min(0).max(100).nullable(),
  /** Whether a question that must be a yes is a no. */
  ruledOut: z.boolean(),
  decision: z.enum(fitDecisions),
  at: timestampSchema,
});

export const fundSummarySchema = z.strictObject({
  id: idSchema,
  funder: nameSchema,
  name: z.string(),
  currency: currencySchema,
  smallestMinor: minorSchema.nullable(),
  largestMinor: minorSchema.nullable(),
  opensOn: dateSchema.nullable(),
  closesOn: dateSchema.nullable(),
  decisionOn: dateSchema.nullable(),
  state: z.enum(fundStates),
  archived: z.boolean(),
  /** The newest fit check. */
  fit: fitResultSchema.nullable(),
  /** Bids to it that are being prepared or with the funder. */
  openBids: count,
});
export type FundSummary = z.infer<typeof fundSummarySchema>;

export const fitCheckSchema = z.strictObject({
  id: idSchema,
  ...fitResultSchema.shape,
  by: z.string().nullable(),
  note: z.string().nullable(),
  answers: z.array(
    z.strictObject({
      questionId: idSchema,
      /** The question, as it read that day. */
      question: z.string(),
      weight: z.int().min(1).max(3),
      must: z.boolean(),
      answer: z.enum(fitAnswers),
      note: z.string().nullable(),
    }),
  ),
});
export type FitCheck = z.infer<typeof fitCheckSchema>;

export const fundSchema = z.strictObject({
  ...fundSummarySchema.shape,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  about: z.string().nullable(),
  link: z.string().nullable(),
  checks: z.array(fitCheckSchema),
  bids: z.array(bidSummarySchema),
});
export type Fund = z.infer<typeof fundSchema>;

const fundFields = {
  name: line(200, finderMessages.name),
  about: paragraphs(4000),
  link: webAddress(500),
  currency: currencySchema,
  smallestMinor: minorSchema.nullable(),
  largestMinor: minorSchema.nullable(),
  opensOn: dateSchema.nullable(),
  closesOn: dateSchema.nullable(),
  decisionOn: dateSchema.nullable(),
} as const;
type FundFields = z.infer<z.ZodObject<typeof fundFields>>;

const inOrder = (first: string | number | null, last: string | number | null) =>
  first === null || last === null || first <= last;

const fundRules = <T extends z.ZodType<FundFields>>(schema: T) =>
  schema
    .refine((fund) => inOrder(fund.smallestMinor, fund.largestMinor), {
      ...says(finderMessages.amounts),
      path: ['largestMinor'],
    })
    .refine((fund) => inOrder(fund.opensOn, fund.closesOn), {
      ...says(finderMessages.closes),
      path: ['closesOn'],
    })
    .refine((fund) => inOrder(fund.closesOn, fund.decisionOn), {
      ...says(finderMessages.decides),
      path: ['decisionOn'],
    });

export const fundInputSchema = fundRules(z.strictObject({ funderId: idSchema, ...fundFields }));
export type FundInput = z.infer<typeof fundInputSchema>;
export const fundUpdateSchema = fundRules(z.strictObject({ ...fundFields, archived: z.boolean() }));
export type FundUpdate = z.infer<typeof fundUpdateSchema>;

/** Which funds to list: the ones to act on, the ones to come, the ones that are shut, or one no longer followed. */
export const fundShows = ['open', 'closing', 'later', 'closed', 'archived'] as const;
export const fundsQuerySchema = z.strictObject({
  search: optionalLine(100).optional(),
  show: choice(fundShows, finderMessages.choice).optional(),
  decision: choice([...fitDecisions, 'none'], finderMessages.choice).optional(),
  funder: idSchema.optional(),
  cursor: cursorSchema.optional(),
});
export type FundsQuery = z.infer<typeof fundsQuerySchema>;
export const fundListSchema = z.strictObject({
  items: z.array(fundSummarySchema),
  total: count,
  nextCursor: cursorSchema.nullable(),
});
export type FundList = z.infer<typeof fundListSchema>;

export const fitCheckInputSchema = z.strictObject({
  answers: z
    .array(
      z.strictObject({
        questionId: idSchema,
        answer: choice(fitAnswers, finderMessages.choice),
        note: optionalLine(300),
      }),
    )
    .min(1)
    .max(40),
  decision: choice(fitDecisions, finderMessages.choice),
  note: paragraphs(2000),
});
export type FitCheckInput = z.infer<typeof fitCheckInputSchema>;

/** What the organisation has asked a funder for, and got, in the workspace's own currency. */
const recordSchema = z.strictObject({
  openBids: count,
  won: count,
  lost: count,
  wonMinor: minorSchema,
});

export const funderSummarySchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  owner: memberSchema.nullable(),
  archived: z.boolean(),
  /** Funds that are open, or take bids all year. */
  openFunds: count,
  ...recordSchema.shape,
});
export type FunderSummary = z.infer<typeof funderSummarySchema>;

export const funderSchema = z.strictObject({
  ...funderSummarySchema.shape,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  currency: currencySchema,
  missingRates: missingRatesSchema,
  website: z.string().nullable(),
  about: z.string().nullable(),
  /** The same funder on the Funding Map, where that tool is on. */
  openFunderId: idSchema.nullable(),
  /** The same funder in the shared record of organisations, where somebody has said which. */
  organisation: nameSchema.nullable(),
  contacts: z.array(contactSchema),
  funds: z.array(fundSummarySchema),
  bids: z.array(bidSummarySchema),
});
export type Funder = z.infer<typeof funderSchema>;

export const funderInputSchema = z.strictObject({
  name: line(200, finderMessages.name),
  website: webAddress(300),
  about: paragraphs(4000),
  ownerId: idSchema.nullable(),
  openFunderId: idSchema.nullable(),
  organisationId: idSchema.nullable(),
});
export type FunderInput = z.infer<typeof funderInputSchema>;
export const funderUpdateSchema = z.strictObject({
  ...funderInputSchema.shape,
  archived: z.boolean(),
});
export type FunderUpdate = z.infer<typeof funderUpdateSchema>;

export const fundersQuerySchema = z.strictObject({
  search: optionalLine(100).optional(),
  archived: z.literal('true').optional(),
  cursor: cursorSchema.optional(),
});
export type FundersQuery = z.infer<typeof fundersQuerySchema>;
export const funderListSchema = z.strictObject({
  items: z.array(funderSummarySchema),
  total: count,
  currency: currencySchema,
  missingRates: missingRatesSchema,
  nextCursor: cursorSchema.nullable(),
});
export type FunderList = z.infer<typeof funderListSchema>;

/** What has been asked of an organisation as a funder, for its page in CRM. */
export const organisationBidsSchema = z.strictObject({
  /** The funders that are this organisation: usually one. An organisation that is none is not found. */
  funders: z.array(nameSchema),
  ...recordSchema.shape,
  currency: currencySchema,
  missingRates: missingRatesSchema,
  /** The newest few. */
  bids: z.array(bidSummarySchema),
});
export type OrganisationBids = z.infer<typeof organisationBidsSchema>;

/** Every funder still followed, by name, for a list to choose from. */
export const funderNamesSchema = z.strictObject({
  funders: z.array(z.strictObject({ ...nameSchema.shape, funds: z.array(nameSchema) })),
});
export type FunderNames = z.infer<typeof funderNamesSchema>;

/** A funder that open data says has paid for work like theirs. */
export const suggestionSchema = z.strictObject({
  openFunderId: idSchema,
  name: z.string(),
  grants: count,
  averageMinor: minorSchema,
  lastAwardedOn: dateSchema,
  /** Theirs already, under this id. */
  funderId: idSchema.nullable(),
});
export type Suggestion = z.infer<typeof suggestionSchema>;
export const suggestionListSchema = z.strictObject({
  /** False where the Funding Map is off, so there is nothing to look in. */
  mapOn: z.boolean(),
  lookingFor: z.array(z.string()),
  lookingIn: z.array(z.string()),
  since: dateSchema,
  currency: currencySchema,
  suggestions: z.array(suggestionSchema),
});
export type SuggestionList = z.infer<typeof suggestionListSchema>;

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for a candidate (ADR 0095), as staff ask for them and read
// them, and the page a referee answers on. A referee has no account. Their
// link's key is the only thing that lets them in, so it travels in a
// request's body and never in an address the server sees.
//
// Every way a link can stop working reads the same: answered, run out,
// taken back, or for an application that is over. So a link says nothing
// about anyone to somebody who should not have it.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { emailSchema } from '@pixel-scientists/domain/auth';
import { holdsAddress } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { peopleMessages, says, type PeopleMessage } from './messages.ts';
import { line, optionalLine, paragraphs, timestampSchema } from './schemas.ts';

export const MAX_REFERENCES = 6;
/** Links one referee may be sent, the first among them. */
export const MAX_ASKS = 5;
/** The days a link works for, as migration 0476 sets them. */
export const REFERENCE_DAYS = 21;
export const MAX_REFERENCE_ANSWER = 4000;

export const referenceStates = ['asked', 'expired', 'given', 'declined'] as const;

export type ReferenceState = (typeof referenceStates)[number];

/** The most referees a job can ask a candidate to name. */
export const MAX_NAMED_REFEREES = 3;

/** Someone a candidate has named, whether or not anyone has asked them yet. */
export const namedRefereeSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  capacity: z.string(),
  /** Whether the candidate wants to be told before anyone writes to them. */
  askFirst: z.boolean(),
});

export type NamedReferee = z.infer<typeof namedRefereeSchema>;

/** A name is a name: it holds no web or email address. */
const refereeName = (empty: PeopleMessage) =>
  line(200, empty).refine((value) => !holdsAddress(value), says(peopleMessages.refereeNameOnly));

export const nameRefereeSchema = z.strictObject({
  name: refereeName(peopleMessages.refereeOwnName),
  email: emailSchema,
  capacity: line(200, peopleMessages.refereeCapacity),
  askFirst: z.boolean(),
});

export type NameReferee = z.infer<typeof nameRefereeSchema>;

export const referenceSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  capacity: z.string(),
  state: z.enum(referenceStates),
  askedAt: timestampSchema,
  askedBy: z.string().nullable(),
  asks: z.int(),
  /** When their link stops working, while one is out. */
  linkEndsAt: timestampSchema.nullable(),
  answeredAt: timestampSchema.nullable(),
  /** What they were asked and what they wrote. Empty until they answer. */
  answers: z.array(z.object({ question: z.string(), answer: z.string() })),
});

export type Reference = z.infer<typeof referenceSchema>;

export const referenceListSchema = z.object({
  references: z.array(referenceSchema),
  /** Who the candidate has named and nobody has asked yet. */
  named: z.array(namedRefereeSchema),
  /** Referees, asked or only named, whose name has the candidate's own in it. */
  sameName: z.array(z.string()),
  /** What someone asked now would be asked. None until the settings have some. */
  questions: z.array(z.string()),
});

export type ReferenceList = z.infer<typeof referenceListSchema>;

export const referenceInputSchema = z.strictObject({
  name: refereeName(peopleMessages.refereeName),
  email: emailSchema,
  /** How they know the candidate, such as their manager at an earlier job. */
  capacity: optionalLine(200),
  /** Who the candidate named, where that is who is asked. A corrected address is kept on the name too. */
  candidateRefereeId: idSchema.optional(),
});

export type ReferenceInput = z.infer<typeof referenceInputSchema>;

const manage = {
  audience: 'console',
  module: 'people',
  scope: 'tenant',
  permission: 'people.candidates.manage',
} as const;
const list = '/console/recruitment/candidates/:candidateId/references';
const ofCandidate = z.strictObject({ candidateId: idSchema });
const ofReference = z.strictObject({ candidateId: idSchema, referenceId: idSchema });

export const listReferences = defineRoute({
  ...manage,
  method: 'GET',
  path: list,
  params: ofCandidate,
  summary: "Read a candidate's references, recording the read",
  responses: { 200: referenceListSchema },
});

export const askForReference = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: list,
  params: ofCandidate,
  summary: 'Email someone a link to give a candidate a reference',
  body: referenceInputSchema,
  responses: { 201: referenceListSchema },
});

export const askForReferenceAgain = defineRoute({
  ...manage,
  method: 'POST',
  path: `${list}/:referenceId/link`,
  params: ofReference,
  summary: 'Email a referee a new link, which ends the one before',
  responses: { 200: referenceListSchema },
});

export const removeReference = defineRoute({
  ...manage,
  method: 'DELETE',
  path: `${list}/:referenceId`,
  params: ofReference,
  summary: 'Remove a reference, what it says and who gave it',
  responses: { 200: referenceListSchema },
});

export const removeNamedReferee = defineRoute({
  ...manage,
  method: 'DELETE',
  path: '/console/recruitment/candidates/:candidateId/referees/:refereeId',
  params: z.strictObject({ candidateId: idSchema, refereeId: idSchema }),
  summary: 'Take out someone a candidate named, whom nobody has asked',
  responses: { 200: referenceListSchema },
});

export const referenceRoutes = {
  listReferences,
  askForReference,
  askForReferenceAgain,
  removeReference,
  removeNamedReferee,
} as const;

const refereeKey = z.string().max(200);
/**
 * Whose page the link was opened on: the first part of the page's address. It chooses nothing,
 * since the key alone says where to look. The two have to agree.
 */
const refereePage = z.string().max(100);

/** What the page shows whoever holds the link. */
export const refereePageSchema = z.strictObject({
  organisation: z.string(),
  referee: z.string(),
  candidate: z.string(),
  job: z.string(),
  linkEndsAt: timestampSchema,
  timeZone: z.string(),
  questions: z.array(z.string()),
});

export type RefereePage = z.infer<typeof refereePageSchema>;

/** One answer to each question the page showed, in its order. An empty one was left out. */
export const giveReferenceSchema = z.strictObject({
  key: refereeKey,
  openedOn: refereePage,
  answers: z
    .array(paragraphs(MAX_REFERENCE_ANSWER))
    .min(1)
    .max(101)
    .refine((answers) => answers.some((words) => words !== ''), says(peopleMessages.oneAnswer)),
});

export type GiveReference = z.infer<typeof giveReferenceSchema>;

export const refereeSchema = z.strictObject({ key: refereeKey, openedOn: refereePage });

export type Referee = z.infer<typeof refereeSchema>;

const open = {
  audience: 'public',
  module: 'people',
  permission: null,
  scope: null,
  method: 'POST',
} as const;

export const readRefereePage = defineRoute({
  ...open,
  path: '/public/references/page',
  summary: 'Read what a referee is asked, the key from their link in the body',
  body: refereeSchema,
  responses: { 200: refereePageSchema },
});

export const giveReference = defineRoute({
  ...open,
  path: '/public/references/answers',
  summary: 'Give a reference, once, with the key from a link',
  body: giveReferenceSchema,
  responses: { 200: z.strictObject({ given: z.literal(true) }) },
});

export const declineReference = defineRoute({
  ...open,
  path: '/public/references/refusal',
  summary: 'Say that a referee cannot give a reference, with the key from their link',
  body: refereeSchema,
  responses: { 200: z.strictObject({ declined: z.literal(true) }) },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicReferenceRoutes = {
  readRefereePage,
  giveReference,
  declineReference,
} as const;

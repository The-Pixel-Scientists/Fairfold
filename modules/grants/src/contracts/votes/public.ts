// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The public voting page (ADR 0068, ADR 0019): the second set of routes that
// write with no session, after public forms. No request sets a tenant; each
// goes through one approved database function.
//
// - A vote nobody can see (a draft, another funder's, none at all) is one 404.
// - A voter's key travels in a request body, never in an address.
// - Asking to sign up answers the same whoever asks. What differs is in the
//   email, which only the address's owner reads.
// - Results are here once staff publish them, and never before.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema, messages } from '@pixel-scientists/domain/platform';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { voteKindSchema } from './routes.ts';

export const publicVoteMessages = {
  agree: 'Tick the box to say this is true of you.',
  postcode: 'Enter a full UK postcode, such as EX4 3SR.',
  choose: 'Make a choice first.',
  unknown:
    'We do not recognise that link or code. Check it, or ask for a new link if you vote by email.',
  voted: 'This link or code has already been used to vote. Nobody can vote twice.',
  notOpen: 'Voting has not opened yet.',
  closed: 'Voting has closed, so this vote was not counted.',
  invalid: 'Something about this ballot is not allowed. Check your choices and try again.',
} as const;

const count = z.int().min(0);

export const publicVoteSchema = z.strictObject({
  funder: z.string(),
  title: z.string(),
  introduction: z.string(),
  /** What someone who signs up says is true of them. */
  eligibility: z.string(),
  kind: voteKindSchema,
  maxChoices: z.int().nullable(),
  budgetMinor: z.int().nullable(),
  currency: currencySchema,
  opensAt: z.iso.datetime({ offset: true }),
  closesAt: z.iso.datetime({ offset: true }),
  timeZone: z.string(),
  signUp: z.boolean(),
  asksPostcode: z.boolean(),
  state: z.enum(['upcoming', 'open', 'closed', 'published', 'cancelled']),
  options: z.array(
    z.strictObject({
      id: idSchema,
      title: z.string(),
      summary: z.string(),
      costMinor: z.int().nullable(),
      goesForward: z.boolean().nullable(),
      /** Its applicant withdrew it after it went on the ballot. Absent when they have not. */
      withdrawn: z.literal(true).optional(),
    }),
  ),
  results: z
    .strictObject({
      ballots: count,
      voters: count,
      options: z.array(
        z.strictObject({
          optionId: idSchema,
          votes: count,
          score: count,
          place: z.int().min(1),
          tied: z.boolean(),
        }),
      ),
    })
    .nullable(),
  outcomeNote: z.string().nullable(),
});
export type PublicVote = z.infer<typeof publicVoteSchema>;

/** The key from a link: 32 bytes as unpadded base64url. */
const linkKey = /^[A-Za-z0-9_-]{43}$/;
/** A printed code's letters and digits, with none that look alike. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 12;
const printedCode = new RegExp(`^[${CODE_ALPHABET}]{${String(CODE_LENGTH)}}$`);

/** A code as someone may type it, back to how it was printed. Null for anything else. */
export function readCode(typed: string): string | null {
  const code = typed.toUpperCase().replaceAll(/[\s-]/g, '');
  return printedCode.test(code) ? code : null;
}

/** A link's key or a printed code, however it is typed. Anything else is a voter we do not know. */
const key = z.string().trim().min(1).max(100);
export const isLinkKey = (value: string): boolean => linkKey.test(value);

/**
 * The outward half of a UK postcode, `EX4` of `ex4 3sr`, or null where it is
 * not one. Only the shape is checked: this never looks an address up.
 */
export function outwardCode(postcode: string): string | null {
  const match = /^([A-Z]{1,2}[0-9][0-9A-Z]?)[0-9][A-Z]{2}$/.exec(
    postcode.toUpperCase().replaceAll(/\s/g, ''),
  );
  return match?.[1] ?? null;
}

const publicVoteRoute = {
  audience: 'public',
  module: 'grants',
  permission: null,
  scope: null,
  params: z.strictObject({ slug: slugSchema, voteId: idSchema }),
} as const;
const base = '/public/tenants/:slug/votes/:voteId';

export const getPublicVote = defineRoute({
  ...publicVoteRoute,
  method: 'GET',
  path: base,
  summary: 'Read a vote: what is on the ballot, when it is open, and its results once published',
  responses: { 200: publicVoteSchema },
});

export const checkVoter = defineRoute({
  ...publicVoteRoute,
  method: 'POST',
  path: `${base}/voter`,
  summary: 'Say whether a link or a printed code can still vote',
  body: z.strictObject({ key }),
  responses: { 200: z.strictObject({ voter: z.enum(['ready', 'voted', 'unknown']) }) },
});

export const signUpToVote = defineRoute({
  ...publicVoteRoute,
  method: 'POST',
  path: `${base}/sign-up`,
  summary: 'Ask for a voting link by email, answered the same whoever asks',
  body: z.strictObject({
    email: z.string().trim().max(254, messages.emailTooLong).pipe(z.email(messages.email)),
    postcode: z.string().trim().max(10, publicVoteMessages.postcode).default(''),
    /** That the funder's statement of who may vote is true of them. */
    agrees: z.literal(true, publicVoteMessages.agree),
  }),
  responses: { 200: z.strictObject({ asked: z.literal(true) }) },
});

export const castBallot = defineRoute({
  ...publicVoteRoute,
  method: 'POST',
  path: `${base}/ballot`,
  summary: "Cast a voter's one ballot, which nobody can trace, change or take back",
  body: z.strictObject({
    key,
    /** In the voter's order where the ballot is ranked. */
    choices: z.array(idSchema).min(1, publicVoteMessages.choose).max(100),
  }),
  responses: { 200: z.strictObject({ cast: z.literal(true) }) },
});

/** Every route with no permission here, for the API's checks and review. */
export const publicVoteRoutes = { getPublicVote, checkVoter, signUpToVote, castBallot } as const;

export type CheckVoterBody = z.output<typeof checkVoter.body>;
export type SignUpToVoteBody = z.output<typeof signUpToVote.body>;
export type CastBallotBody = z.output<typeof castBallot.body>;

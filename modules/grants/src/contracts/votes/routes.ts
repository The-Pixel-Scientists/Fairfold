// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Community votes, for staff (#119, ADR 0068). A round's shortlist goes to a
// vote. Staff who can read submissions read votes; those who set up
// programmes set a vote up and keep its register; those who record decisions
// count and confirm; those who release decisions publish the results.
//
// - While voting is open nobody sees a ballot, or who has voted. Turnout is
//   a number for each day.
// - A count is worked out from the ballots and kept. Counting again adds one.
// - Confirming says what staff make of the count. It records no decision and
//   makes no award (architecture rule 9).
// - Audited with ids, states and counts, never a voter's address or a ballot.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema, messages } from '@pixel-scientists/domain/platform';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import { localDateTimeSchema } from '../programme/inputs.ts';
import { outcomeSchema } from '../programme/lists.ts';
import { voteKinds } from './count.ts';
import type { VoteKind } from './count.ts';

const keysOf = <K extends string>(record: Readonly<Record<K, unknown>>) =>
  Object.keys(record) as [K, ...K[]];

export const voteKindSchema = z.enum(keysOf<VoteKind>(voteKinds));

/** Where a vote is, worked out from its status and the clock. */
export const voteStates = {
  draft: 'Being set up',
  upcoming: 'Set, not open yet',
  open: 'Voting open',
  closed: 'Closed, to count',
  counted: 'Counted, to confirm',
  confirmed: 'Outcome confirmed',
  published: 'Results published',
  cancelled: 'Cancelled',
} as const;
export type VoteState = keyof typeof voteStates;
export const voteStateSchema = z.enum(keysOf<VoteState>(voteStates));

/** What needs doing across votes, each a filter on the list. */
export const voteNeeds = {
  finish: 'Opening date near or passed, still being set up',
  links: 'Voters waiting for their link',
  count: 'To count',
  confirm: 'To confirm',
  publish: 'Ready to publish',
} as const;
export type VoteNeed = keyof typeof voteNeeds;
const voteNeedSchema = z.enum(keysOf<VoteNeed>(voteNeeds));

export const VOTE_LIMITS = {
  options: 100,
  voters: 20_000,
  addAtOnce: 500,
  codesAtOnce: 500,
  outcode: /^[A-Z]{1,2}([0-9][0-9A-Z]?)?$/,
} as const;

export const voteMessages = {
  title: 'Enter a title of up to 200 characters.',
  introduction: 'Use 4,000 characters or fewer.',
  eligibility: 'Use 1,000 characters or fewer.',
  sayWhoMayVote: 'Say who may vote. Everybody who signs up has to agree that it is true of them.',
  closesAfterOpens: 'Enter a closing date and time after voting opens.',
  closesInFuture: 'Enter a closing date and time in the future.',
  closesLater: 'Enter a closing date and time after the present one.',
  notOnClock: 'The clocks go forward over this time. Enter another.',
  maxChoices: 'Enter how many a voter may choose, from 1 to 100.',
  budget: 'Enter the budget voters share out, more than nothing.',
  budgetTooSmall: 'Nothing on the ballot fits this budget. Raise it, or check the costs.',
  postcodeArea: 'Enter the first part of each postcode, such as EX4, or its letters, such as EX.',
  areasNeedSignUp:
    'Postcodes are only asked for when people sign up. Turn signing up on, or remove them.',
  roundOpen: 'Choose a round with submissions to vote on.',
  notDraft: 'The vote is set, so what voters see cannot change. Undo setting it first.',
  opened: 'Voting has opened, so this cannot change now.',
  notReady: 'Before you set the vote, put this right.',
  needsTwo: 'Put at least two submissions on the ballot.',
  needsAgreement:
    'For each submission on the ballot, tick to say its applicant agreed to the words voters will read.',
  needsCosts: 'Enter what each submission on the ballot costs, so voters can share out the budget.',
  needsWayIn: 'Add some voters, print codes, or let people sign up.',
  tooManyChoices:
    'Voters may choose more than there are on the ballot. Lower the limit, or add another.',
  optionTwice: 'That submission is already on the ballot.',
  notInRound: 'Choose a submission in this round.',
  optionsFull: 'A ballot holds up to 100 submissions.',
  optionOrder: 'The ballot has changed since you opened this page. Reload it and try again.',
  registerClosed: 'Voting has closed, so the register has too.',
  registerFull: 'A vote holds up to 20,000 voters.',
  noVoters: 'Enter at least one email address.',
  notSet: 'Set the vote first, so the emails say when voting opens and closes.',
  notOpen: 'Reminders go out while voting is open.',
  remindedToday: 'You sent a reminder in the last 24 hours. Wait a day before the next.',
  nobodyWaiting: 'Everybody with an email address has been sent their link.',
  notClosed: 'Voting is still open. Count once it has closed.',
  countFirst: 'Count the votes first.',
  chooseEach: 'Say whether each one goes forward.',
  reasonNeeded: 'Say why this one does not go forward. One with less support does.',
  confirmFirst: 'Confirm the outcome first.',
  withdrawnForward: 'This submission has been withdrawn, so it cannot go forward.',
  withdrawnSince:
    'One that goes forward has been withdrawn since. Change the outcome before you publish the results.',
  undecided:
    'Applicants have to hear from you before they read a result. Record and release a decision for everybody on the ballot first.',
  published: 'The results are published, so nothing here changes.',
  cancelled: 'The vote was cancelled, so nothing here changes.',
} as const;

const named = z.object({ id: idSchema, title: z.string() });
const member = z.object({ membershipId: idSchema, name: z.string().nullable() });
const count = z.int().min(0);

export const voteOptionSchema = z.object({
  id: idSchema,
  submission: z.object({ id: idSchema, applicant: z.string() }),
  title: z.string(),
  summary: z.string(),
  costMinor: z.int().nullable(),
  agreed: z.boolean(),
  outcome: z.object({ goesForward: z.boolean(), reason: z.string() }).nullable(),
  /** Whether the applicant's own decision has been released, which publishing waits for. */
  decisionReleased: z.boolean(),
  /** What the applicant was told. Absent until their decision is released. */
  decision: outcomeSchema.optional(),
  /** Its applicant withdrew it, so it gets no decision and cannot go forward. Absent when they have not. */
  withdrawn: z.boolean().optional(),
  /** When what is kept about it here last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});
export type VoteOption = z.infer<typeof voteOptionSchema>;

const countedOptionSchema = z.object({
  optionId: idSchema,
  votes: count,
  score: count,
  place: z.int().min(1),
  tied: z.boolean(),
});

export const voteCountSchema = z.object({
  number: z.int(),
  countedAt: z.iso.datetime(),
  countedBy: member,
  voters: count,
  ballots: count,
  /** Ballots, voters marked as having voted, and entries in the audit log are the same number. */
  agrees: z.boolean(),
  results: z.array(countedOptionSchema),
  /** SHA-256 over the ballots, in hex: the same ballots always give the same one. */
  digest: z.string(),
});
export type VoteCount = z.infer<typeof voteCountSchema>;

export const voteDetailSchema = z.object({
  id: idSchema,
  title: z.string(),
  introduction: z.string(),
  eligibility: z.string(),
  round: named,
  programme: named,
  kind: voteKindSchema,
  maxChoices: z.int().nullable(),
  budgetMinor: z.int().nullable(),
  currency: currencySchema,
  /** On the clock of `timeZone`, as `2027-02-02T09:00`. */
  opensAt: z.string(),
  closesAt: z.string(),
  timeZone: z.string(),
  signUp: z.boolean(),
  postcodeAreas: z.array(z.string()),
  keepVotersDays: z.int(),
  state: voteStateSchema,
  /** The public page, which works once the vote is set. */
  publicUrl: z.url(),
  options: z.array(voteOptionSchema),
  /** When any of them last changed, its place included (ADR 0089). Null for none, and left out by a server that does not report it. */
  optionsUpdatedAt: z.iso.datetime().nullable().optional(),
  register: z.object({
    voters: count,
    listed: count,
    signedUp: count,
    codes: count,
    /** Listed voters with an address and no link yet. */
    waiting: count,
    /** Asked for and on their way. */
    sending: count,
    failed: count,
    remindedAt: z.iso.datetime().nullable(),
  }),
  /** Ballots cast on each day of voting, on the vote's own clock. */
  turnout: z.array(z.object({ day: z.iso.date(), ballots: count })),
  /** What stops the vote being set. Empty once nothing does. */
  toFinish: z.array(z.string()),
  /** Newest first. */
  counts: z.array(voteCountSchema),
  outcomeNote: z.string(),
  updatedBy: member,
  updatedAt: z.iso.datetime(),
});
export type VoteDetail = z.infer<typeof voteDetailSchema>;

export const VOTE_PAGE_SIZE = 25;
export const VOTER_PAGE_SIZE = 50;

const page = z
  .string()
  .regex(/^[1-9][0-9]{0,3}$/)
  .optional();

export const voteQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  programme: idSchema.optional(),
  state: voteStateSchema.optional(),
  need: voteNeedSchema.optional(),
  page,
});
export type VoteQuery = z.infer<typeof voteQuerySchema>;

export const voteRowSchema = z.object({
  id: idSchema,
  title: z.string(),
  round: named,
  programme: named,
  kind: voteKindSchema,
  state: voteStateSchema,
  opensAt: z.string(),
  closesAt: z.string(),
  options: count,
  voters: count,
  ballots: count,
  needs: z.array(voteNeedSchema),
});
export type VoteRow = z.infer<typeof voteRowSchema>;

export const voteListSchema = z.object({
  totals: z.object({
    votes: count,
    open: count,
    /** Ballots cast in every vote so far, and in the last 12 months. */
    ballots: count,
    ballotsLastYear: count,
    needs: z.record(voteNeedSchema, count),
  }),
  /** Votes that have closed, oldest first, up to the last 12: how many could vote and did. */
  history: z.array(
    z.object({
      id: idSchema,
      title: z.string(),
      closedOn: z.iso.date(),
      voters: count,
      ballots: count,
    }),
  ),
  programmes: z.array(named),
  votes: z.array(voteRowSchema),
  matching: count,
  page: z.int(),
  pages: z.int(),
});
export type VoteList = z.infer<typeof voteListSchema>;

const area = z
  .string()
  .trim()
  .toUpperCase()
  .regex(VOTE_LIMITS.outcode, { error: voteMessages.postcodeArea });

export const voteInputSchema = z
  .strictObject({
    title: z.string().trim().min(1, voteMessages.title).max(200, voteMessages.title),
    introduction: z.string().trim().max(4000, voteMessages.introduction).default(''),
    eligibility: z.string().trim().max(1000, voteMessages.eligibility).default(''),
    kind: voteKindSchema,
    maxChoices: z
      .int(voteMessages.maxChoices)
      .min(1, voteMessages.maxChoices)
      .max(100, voteMessages.maxChoices)
      .nullable()
      .default(null),
    budgetMinor: z
      .int(voteMessages.budget)
      .min(1, voteMessages.budget)
      .max(100_000_000_000, voteMessages.budget)
      .nullable()
      .default(null),
    /** On the round's own clock. */
    opensAt: localDateTimeSchema,
    closesAt: localDateTimeSchema,
    signUp: z.boolean().default(false),
    postcodeAreas: z.array(area).max(200).default([]),
    keepVotersDays: z.int().min(1).max(365).default(180),
  })
  .superRefine((vote, context) => {
    const refuse = (field: string, message: string) => {
      context.addIssue({ code: 'custom', path: [field], message });
    };
    const limited = vote.kind === 'several' || vote.kind === 'ranked';
    if (limited && vote.maxChoices === null) refuse('maxChoices', voteMessages.maxChoices);
    if (vote.kind === 'budget' && vote.budgetMinor === null) {
      refuse('budgetMinor', voteMessages.budget);
    }
    if (vote.closesAt <= vote.opensAt) refuse('closesAt', voteMessages.closesAfterOpens);
    if (vote.signUp && vote.eligibility === '') {
      refuse('eligibility', voteMessages.sayWhoMayVote);
    }
    if (!vote.signUp && vote.postcodeAreas.length > 0) {
      refuse('postcodeAreas', voteMessages.areasNeedSignUp);
    }
  });
export type VoteInput = z.input<typeof voteInputSchema>;
export type VoteBody = z.output<typeof voteInputSchema>;

export const voteOptionInputSchema = z.strictObject({
  title: z.string().trim().min(1, voteMessages.title).max(200, voteMessages.title),
  summary: z.string().trim().max(2000, 'Use 2,000 characters or fewer.').default(''),
  costMinor: z.int().min(1).max(100_000_000_000).nullable().default(null),
  /** Staff's word that the applicant agreed to these words. */
  agreed: z.boolean().default(false),
});
export type VoteOptionInput = z.input<typeof voteOptionInputSchema>;
export type VoteOptionBody = z.output<typeof voteOptionInputSchema>;

/** A submission in the vote's round that could go on the ballot. */
export const voteCandidateSchema = z.object({
  submissionId: idSchema,
  applicant: z.string(),
  /** Where it has got to in the round. */
  stage: z.string(),
  submittedAt: z.iso.datetime(),
});
export type VoteCandidate = z.infer<typeof voteCandidateSchema>;

export const voterRoutes = {
  list: 'Your list',
  sign_up: 'Signed up',
  code: 'Printed code',
} as const;
export type VoterRoute = keyof typeof voterRoutes;
const voterRouteSchema = z.enum(keysOf<VoterRoute>(voterRoutes));

export const voterSchema = z.object({
  id: idSchema,
  route: voterRouteSchema,
  email: z.string().nullable(),
  name: z.string(),
  batch: z.string(),
  link: z.enum(['none', 'waiting', 'sent', 'failed']),
  addedAt: z.iso.datetime(),
  /** Null while voting is open: nobody can see who has voted until it closes. */
  voted: z.boolean().nullable(),
});
export type Voter = z.infer<typeof voterSchema>;

export const voterQuerySchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  route: voterRouteSchema.optional(),
  link: z.enum(['waiting', 'failed']).optional(),
  page,
});
export type VoterQuery = z.infer<typeof voterQuerySchema>;

export const voterListSchema = z.object({
  voters: z.array(voterSchema),
  /** Each pile of printed codes, and how many it holds. */
  batches: z.array(z.object({ batch: z.string(), codes: count })),
  matching: count,
  page: z.int(),
  pages: z.int(),
});
export type VoterList = z.infer<typeof voterListSchema>;

export const votersInputSchema = z.strictObject({
  voters: z
    .array(
      z.strictObject({
        email: z
          .string()
          .trim()
          .max(254)
          .pipe(z.email({ error: messages.email })),
        name: z.string().trim().max(200).default(''),
      }),
    )
    .min(1, voteMessages.noVoters)
    .max(VOTE_LIMITS.addAtOnce),
});
export type VotersInput = z.input<typeof votersInputSchema>;
export type VotersBody = z.output<typeof votersInputSchema>;

export const codesInputSchema = z.strictObject({
  codes: z.int().min(1).max(VOTE_LIMITS.codesAtOnce),
  /** Where they are going, such as the event's name. */
  batch: z.string().trim().max(100).default(''),
});
export type CodesInput = z.input<typeof codesInputSchema>;
export type CodesBody = z.output<typeof codesInputSchema>;

export const voteMoveSchema = z.discriminatedUnion('to', [
  /** Voting opens at its time, and what voters see is fixed. */
  z.strictObject({ to: z.literal('set') }),
  /** Back to being set up, before voting opens. */
  z.strictObject({ to: z.literal('draft') }),
  z.strictObject({ to: z.literal('extended'), closesAt: localDateTimeSchema }),
  z.strictObject({ to: z.literal('closed') }),
  z.strictObject({ to: z.literal('cancelled') }),
]);
export type VoteMove = z.input<typeof voteMoveSchema>;

export const voteOutcomeSchema = z.strictObject({
  options: z
    .array(
      z.strictObject({
        optionId: idSchema,
        goesForward: z.boolean(),
        /** Needed where it departs from the count, and shown to staff alone. */
        reason: z.string().trim().max(500).default(''),
      }),
    )
    .min(1)
    .max(VOTE_LIMITS.options),
  /** Shown on the public page with the results. */
  note: z.string().trim().max(2000).default(''),
});
export type VoteOutcome = z.input<typeof voteOutcomeSchema>;
export type VoteOutcomeBody = z.output<typeof voteOutcomeSchema>;

const staff = { audience: 'console', module: 'grants', scope: 'tenant' } as const;
const read = { ...staff, permission: 'grants.applications.read' } as const;
const manage = { ...staff, permission: 'grants.programmes.manage' } as const;
const decide = { ...staff, permission: 'grants.decisions.record' } as const;
const release = { ...staff, permission: 'grants.decisions.release', stepUp: true } as const;

const vote = z.strictObject({ voteId: idSchema });
const option = z.strictObject({ voteId: idSchema, voteOptionId: idSchema });
const base = '/console/votes/:voteId';
const answers = { responses: { 200: voteDetailSchema } } as const;

export const listVotes = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/votes',
  summary: 'List community votes, with what needs doing and turnout over time',
  query: voteQuerySchema,
  responses: { 200: voteListSchema },
});

export const createVote = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/rounds/:roundId/votes',
  summary: "Start a vote on a round's submissions, as a draft",
  params: z.strictObject({ roundId: idSchema }),
  body: voteInputSchema,
  idempotent: true,
  responses: { 201: voteDetailSchema },
});

export const getVote = defineRoute({
  ...read,
  method: 'GET',
  path: base,
  summary: 'Show a vote: what is on its ballot, register, turnout, counts and outcome',
  params: vote,
  ...answers,
});

export const updateVote = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: base,
  summary: 'Change a vote that is still being set up',
  params: vote,
  body: voteInputSchema,
  ...answers,
});

export const moveVote = defineRoute({
  ...manage,
  method: 'POST',
  path: `${base}/move`,
  summary: 'Set a vote, undo setting it, extend it, close it now or cancel it',
  params: vote,
  body: voteMoveSchema,
  ...answers,
});

export const getVoteHistory = defineRoute({
  ...read,
  method: 'GET',
  path: `${base}/history`,
  summary: "Show a vote's history from the audit log",
  params: vote,
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const listVoteCandidates = defineRoute({
  ...manage,
  method: 'GET',
  path: `${base}/candidates`,
  summary: "Find submissions in the vote's round that are not on the ballot, up to 50",
  params: vote,
  query: z.strictObject({ q: z.string().trim().max(100).optional() }),
  responses: { 200: z.object({ candidates: z.array(voteCandidateSchema), more: z.boolean() }) },
});

export const addVoteOption = defineRoute({
  ...manage,
  method: 'POST',
  path: `${base}/options`,
  summary: 'Put a submission on the ballot, in words written for voters',
  params: vote,
  body: voteOptionInputSchema.extend({ submissionId: idSchema }),
  ...answers,
});

export const orderVoteOptions = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: `${base}/options`,
  summary: 'Set the order of the ballot',
  params: vote,
  body: z.strictObject({ optionIds: z.array(idSchema).min(1).max(VOTE_LIMITS.options) }),
  ...answers,
});

export const changeVoteOption = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: `${base}/options/:voteOptionId`,
  summary: 'Change what voters read about a submission',
  params: option,
  body: voteOptionInputSchema,
  ...answers,
});

export const removeVoteOption = defineRoute({
  ...manage,
  method: 'DELETE',
  path: `${base}/options/:voteOptionId`,
  summary: 'Take a submission off the ballot',
  params: option,
  ...answers,
});

export const listVoters = defineRoute({
  ...manage,
  method: 'GET',
  path: `${base}/voters`,
  summary: "List a vote's register, and after voting closes who voted",
  params: vote,
  query: voterQuerySchema,
  responses: { 200: voterListSchema },
});

export const addVoters = defineRoute({
  ...manage,
  method: 'POST',
  path: `${base}/voters`,
  summary: 'Add up to 500 people to the register by email address',
  params: vote,
  body: votersInputSchema,
  responses: { 200: z.object({ added: count, already: count }) },
});

export const createVoteCodes = defineRoute({
  ...manage,
  method: 'POST',
  path: `${base}/codes`,
  summary: 'Make printed voting codes, which are shown this once',
  params: vote,
  body: codesInputSchema,
  responses: { 200: z.object({ codes: z.array(z.string()) }) },
});

export const removeVoter = defineRoute({
  ...manage,
  method: 'DELETE',
  path: `${base}/voters/:voterId`,
  summary: "Take a voter off before voting opens, or remove a person's details after",
  params: z.strictObject({ voteId: idSchema, voterId: idSchema }),
  responses: { 200: z.object({ removed: z.enum(['voter', 'details']) }) },
});

export const sendVoteLinks = defineRoute({
  ...manage,
  method: 'POST',
  path: `${base}/links`,
  summary: 'Email voting links to listed voters without one, or remind those who have not voted',
  params: vote,
  body: z.strictObject({ to: z.enum(['waiting', 'not_voted']) }),
  ...answers,
});

export const countVote = defineRoute({
  ...decide,
  method: 'POST',
  path: `${base}/count`,
  summary: 'Count the ballots once voting has closed, or count them again',
  params: vote,
  ...answers,
});

export const confirmVote = defineRoute({
  ...decide,
  method: 'PUT',
  refusesStale: true,
  path: `${base}/outcome`,
  summary: 'Confirm which submissions go forward, which records no decision',
  params: vote,
  body: voteOutcomeSchema,
  ...answers,
});

export const publishVote = defineRoute({
  ...release,
  method: 'POST',
  path: `${base}/publish`,
  summary: 'Publish the results on the public page, once every applicant has their decision',
  params: vote,
  ...answers,
});

export const voteRoutes = {
  listVotes,
  createVote,
  getVote,
  updateVote,
  moveVote,
  getVoteHistory,
  listVoteCandidates,
  addVoteOption,
  orderVoteOptions,
  changeVoteOption,
  removeVoteOption,
  listVoters,
  addVoters,
  createVoteCodes,
  removeVoter,
  sendVoteLinks,
  countVote,
  confirmVote,
  publishVote,
} as const;

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Deciding something between a group's meetings (ADR 0091). Staff put a
// proposal to the group with a day to answer by, trustees answer it in the
// portal, and staff record what came of it: that makes a decision, with the
// answers as its votes. Nothing is decided by a count alone, since a group's
// own rules say what a decision outside a meeting takes.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { commentInputSchema, commentSchema, trusteeCommentSchema } from './comments.ts';
import {
  decisionInputSchema,
  decisionSchema,
  decisionUpdateSchema,
  voteChoices,
} from './decisions.ts';
import { governanceMessages, says } from './messages.ts';
import {
  choice,
  dateSchema,
  line,
  namedSchema,
  pagedFields,
  pageSchema,
  paragraphs,
  timestampSchema,
} from './schemas.ts';

/**
 * Stands for what the caller was shown. It comes with a proposal and goes
 * back with an answer or an outcome, so nobody votes on wording they have
 * not read, or records an outcome on answers they have not seen.
 */
const readingSchema = z.string().min(1).max(64);

export const proposalStatuses = ['open', 'decided', 'withdrawn'] as const;
export type ProposalStatus = (typeof proposalStatuses)[number];

export const MAX_PROPOSAL_TEXT = 10_000;

const text = (max: number, empty: Parameters<typeof says>[0]) =>
  paragraphs(max).refine((value) => value !== '', says(empty));

const wording = {
  title: line(200, governanceMessages.proposalTitle),
  text: text(MAX_PROPOSAL_TEXT, governanceMessages.proposalText),
  /** The last day members can answer. */
  closesOn: dateSchema,
  /** The organisations it is about, which members' declared interests are checked against. */
  subjectIds: decisionInputSchema.shape.subjectIds,
};

export const proposalInputSchema = z.strictObject({ boardId: idSchema, ...wording });
export type ProposalInput = z.infer<typeof proposalInputSchema>;

/** Once somebody has answered, only the closing day can change. */
export const proposalUpdateSchema = z.strictObject(wording);
export type ProposalUpdate = z.infer<typeof proposalUpdateSchema>;

/** What came of it. Members who answered some other way, such as by phone, are named here. */
export const proposalDecisionSchema = z.strictObject({
  outcome: decisionInputSchema.shape.outcome,
  decidedOn: decisionInputSchema.shape.decidedOn,
  otherVotes: decisionUpdateSchema.shape.namedVotes,
  conflictsConfirmed: decisionInputSchema.shape.conflictsConfirmed,
  reading: readingSchema,
});
export type ProposalDecision = z.infer<typeof proposalDecisionSchema>;

const outcomeSchema = decisionSchema.pick({ id: true, outcome: true, decidedOn: true });

const rowFields = {
  id: idSchema,
  title: z.string(),
  closesOn: dateSchema,
  status: z.enum(proposalStatuses),
  /** Members who have answered, and members with an open seat today. */
  answered: z.int().min(0),
  asked: z.int().min(0),
  /** Null until an outcome is recorded. */
  decision: outcomeSchema.nullable(),
};

export const proposalRowSchema = z.object(rowFields);
export type ProposalRow = z.infer<typeof proposalRowSchema>;

/** A group's proposals: the open ones by closing day, then the rest, latest first. */
export const proposalListSchema = z.object({
  today: dateSchema,
  proposals: z.array(proposalRowSchema),
});
export type ProposalList = z.infer<typeof proposalListSchema>;

export const proposalSchema = z.object({
  ...rowFields,
  today: dateSchema,
  board: namedSchema.extend({
    quorum: z.int().nullable(),
    conflictRule: z.enum(['warn', 'stop']),
    archived: z.boolean(),
  }),
  text: z.string(),
  /** Changes with the wording, what it is about and every answer. */
  reading: readingSchema,
  subjects: z.array(z.object({ id: idSchema, name: z.string().nullable() })),
  /** The last day members were reminded. */
  remindedOn: dateSchema.nullable(),
  /** Everybody with an open seat, and anybody who answered before theirs ended. */
  people: z.array(
    z.object({
      personId: idSchema,
      name: z.string().nullable(),
      choice: z.enum(voteChoices).nullable(),
      answeredAt: timestampSchema.nullable(),
      /** They have declared an interest in an organisation the proposal is about. */
      declaredInterest: z.boolean(),
      /** Whether they can open the trustees' pages in the portal to answer. */
      hasAccess: z.boolean(),
      sits: z.boolean(),
    }),
  ),
  comments: z.array(commentSchema),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Proposal = z.infer<typeof proposalSchema>;

/** A proposal as a trustee's list has it. */
export const trusteeProposalRowSchema = z.object({
  ...rowFields,
  board: namedSchema,
  /** Whether it still takes answers today. */
  open: z.boolean(),
  /** How the trustee answered. */
  choice: z.enum(voteChoices).nullable(),
});
export type TrusteeProposalRow = z.infer<typeof trusteeProposalRowSchema>;

export const trusteeProposalsQuerySchema = z.strictObject({ page: pageSchema });
export type TrusteeProposalsQuery = z.infer<typeof trusteeProposalsQuerySchema>;

export const trusteeProposalsSchema = z.object({
  today: dateSchema,
  proposals: z.array(trusteeProposalRowSchema),
  ...pagedFields,
});
export type TrusteeProposals = z.infer<typeof trusteeProposalsSchema>;

export const trusteeProposalSchema = trusteeProposalRowSchema.extend({
  today: dateSchema,
  text: z.string(),
  /** Changes with the wording and what it is about. */
  reading: readingSchema,
  subjects: z.array(z.string()),
  /** When the trustee last answered, which a new answer sends back (ADR 0089). */
  answeredAt: timestampSchema.nullable(),
  /**
   * Set where the trustee has declared an interest in an organisation the
   * proposal is about: `stop` where the group's rule is that they then take
   * no part, `warn` where they may vote once they have confirmed it.
   */
  conflict: z.enum(['warn', 'stop']).nullable(),
  /** How it fell, once decided. Never who voted which way (ADR 0069). */
  votes: decisionSchema.shape.votes,
  comments: z.array(trusteeCommentSchema),
});
export type TrusteeProposal = z.infer<typeof trusteeProposalSchema>;

export const proposalAnswerSchema = z.strictObject({
  choice: choice(voteChoices, governanceMessages.yourVote),
  /** That a trustee with a declared interest means to vote all the same. */
  conflictConfirmed: z.boolean().default(false),
  reading: readingSchema,
});
export type ProposalAnswer = z.infer<typeof proposalAnswerSchema>;

const staff = { audience: 'console', module: 'governance', scope: 'tenant' } as const;
const read = { ...staff, permission: 'governance.records.read' } as const;
const run = { ...staff, permission: 'governance.meetings.manage' } as const;
const proposal = { params: z.strictObject({ proposalId: idSchema }) } as const;

export const listProposals = defineRoute({
  ...read,
  params: z.strictObject({ boardId: idSchema }),
  method: 'GET',
  path: '/console/boards/:boardId/proposals',
  summary: 'List what a group has been asked to decide between meetings, open ones first',
  responses: { 200: proposalListSchema },
});

export const getProposal = defineRoute({
  ...read,
  ...proposal,
  method: 'GET',
  path: '/console/board-proposals/:proposalId',
  summary: 'Read a proposal with the answers so far',
  responses: { 200: proposalSchema },
});

export const createProposal = defineRoute({
  ...run,
  method: 'POST',
  idempotent: true,
  path: '/console/board-proposals',
  summary: 'Put a proposal to a group and email the members who can answer it',
  body: proposalInputSchema,
  responses: { 201: proposalSchema },
});

export const updateProposal = defineRoute({
  ...run,
  ...proposal,
  method: 'PUT',
  refusesStale: true,
  path: '/console/board-proposals/:proposalId',
  summary: "Change a proposal's closing day, or its wording until somebody has answered",
  body: proposalUpdateSchema,
  responses: { 200: proposalSchema },
});

export const withdrawProposal = defineRoute({
  ...run,
  ...proposal,
  method: 'POST',
  path: '/console/board-proposals/:proposalId/withdraw',
  summary: 'Withdraw a proposal, which then takes no more answers',
  responses: { 200: proposalSchema },
});

export const remindProposal = defineRoute({
  ...run,
  ...proposal,
  method: 'POST',
  path: '/console/board-proposals/:proposalId/reminders',
  summary: 'Email the members who have not answered yet, once a day at most',
  responses: { 200: proposalSchema },
});

export const commentOnProposal = defineRoute({
  ...run,
  ...proposal,
  method: 'POST',
  path: '/console/board-proposals/:proposalId/comments',
  summary: 'Answer a question about a proposal, where the whole group can read it',
  body: commentInputSchema,
  responses: { 200: proposalSchema },
});

export const decideProposal = defineRoute({
  ...run,
  ...proposal,
  method: 'POST',
  path: '/console/board-proposals/:proposalId/decision',
  summary: 'Record what came of a proposal, as a decision with the answers as its votes',
  body: proposalDecisionSchema,
  responses: { 200: proposalSchema },
});

const board = {
  audience: 'portal',
  module: 'governance',
  permission: 'governance.boards.attend',
  scope: 'own_board',
} as const;

export const listTrusteeProposals = defineRoute({
  ...board,
  method: 'GET',
  path: '/portal/board/proposals',
  summary: "List what the caller's groups have been asked to decide, open ones first",
  query: trusteeProposalsQuerySchema,
  responses: { 200: trusteeProposalsSchema },
});

export const getTrusteeProposal = defineRoute({
  ...board,
  ...proposal,
  method: 'GET',
  path: '/portal/board/proposals/:proposalId',
  summary: "Read a proposal put to one of the caller's groups",
  responses: { 200: trusteeProposalSchema },
});

export const answerProposal = defineRoute({
  ...board,
  ...proposal,
  method: 'PUT',
  refusesStale: true,
  path: '/portal/board/proposals/:proposalId/answer',
  summary: "Answer a proposal, or change the caller's answer while it is open",
  body: proposalAnswerSchema,
  responses: { 200: trusteeProposalSchema },
});

export const commentAsTrustee = defineRoute({
  ...board,
  ...proposal,
  method: 'POST',
  path: '/portal/board/proposals/:proposalId/comments',
  summary: 'Say something about a proposal, where the whole group can read it',
  body: commentInputSchema,
  responses: { 200: trusteeProposalSchema },
});

export const proposalRoutes = {
  listProposals,
  getProposal,
  createProposal,
  updateProposal,
  withdrawProposal,
  remindProposal,
  commentOnProposal,
  decideProposal,
  listTrusteeProposals,
  getTrusteeProposal,
  answerProposal,
  commentAsTrustee,
} as const;

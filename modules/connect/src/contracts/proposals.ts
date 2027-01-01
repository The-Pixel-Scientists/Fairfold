// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes an agent proposes and a person decides (ADR 0082). An agent says
// what it would change on one record and why. Nothing changes until someone
// who may make that change themselves has seen each part as it stands and
// as it would become, and says yes. The change is then made by the record's
// own route, with that person's permission and in their name.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { connectMessages, says } from './messages.ts';
import { choice, cursorSchema, paragraph, timestampSchema } from './schemas.ts';
import { toolNameSchema } from './agents.ts';

/**
 * Where a proposed change has got to. `made` and `declined` are a person's
 * decision, `withdrawn` is the member the agent acts for taking it back,
 * and `expired` is nobody deciding in time.
 */
export const proposalStates = ['waiting', 'made', 'declined', 'withdrawn', 'expired'] as const;

export type ProposalState = (typeof proposalStates)[number];

export const MAX_PROPOSAL_REASON = 1000;
export const MAX_PROPOSAL_NOTE = 1000;
export const PROPOSALS_PAGE = 50;
/** The most changes one connection may have waiting: past it an agent is told to wait. */
export const MAX_WAITING_PROPOSALS = 100;
/** A waiting change this close to running out is counted as nearly out of time. */
export const PROPOSAL_ENDING_DAYS = 3;
/** How many months the figures cover, this one included. */
export const PROPOSAL_MONTHS = 12;

export const DEFAULT_PROPOSAL_DAYS = 14;
export const DEFAULT_KEEP_PROPOSALS_DAYS = 365;

/** Why the reader cannot make a proposed change now; null when they can. */
export const proposalBlocks = [
  'settled',
  'no_permission',
  'second_person',
  'changed',
  'unavailable',
  'tool_off',
] as const;

export type ProposalBlock = (typeof proposalBlocks)[number];

const person = z.object({ id: idSchema, name: z.string().nullable() });

/** A proposed change in a list. */
export const proposalSchema = z.object({
  id: idSchema,
  /** The tool the agent used, and what it proposes, such as "Change an organisation's details". */
  tool: toolNameSchema,
  title: z.string(),
  /** The record's name when the change was proposed. */
  label: z.string(),
  reason: z.string(),
  agent: z.object({ id: idSchema, name: z.string() }),
  /** The member the agent acts for. */
  member: person,
  mine: z.boolean(),
  state: z.enum(proposalStates),
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  settledAt: timestampSchema.nullable(),
  settledBy: person.nullable(),
});

export type Proposal = z.infer<typeof proposalSchema>;

/** One part of the record: as it was when the change was proposed, and as it would become. */
export const proposalRowSchema = z.object({
  field: z.string(),
  label: z.string(),
  /** Null where there is, or would be, nothing. */
  was: z.string().nullable(),
  becomes: z.string().nullable(),
  /** The part as it stands today, only where it has changed since the change was proposed. */
  now: z.object({ value: z.string().nullable() }).nullable(),
});

export type ProposalRow = z.infer<typeof proposalRowSchema>;

export const proposalDetailSchema = proposalSchema.extend({
  /** The record's page, for a reader who may make the change. */
  path: z.string().nullable(),
  /** Null for a reader who may not make this change themselves, and once the words have been erased. */
  rows: z.array(proposalRowSchema).nullable(),
  blocked: z.enum(proposalBlocks).nullable(),
  canDecline: z.boolean(),
  canWithdraw: z.boolean(),
  note: z.string().nullable(),
});

export type ProposalDetail = z.infer<typeof proposalDetailSchema>;

export const proposalViews = ['waiting', 'settled'] as const;

export const proposalQuerySchema = z.strictObject({
  view: z.enum(proposalViews).optional(),
  /** Only the changes the reader's own agents proposed. */
  mine: z.enum(['yes']).optional(),
  tool: toolNameSchema.optional(),
  state: z.enum(proposalStates).optional(),
  cursor: cursorSchema.optional(),
});

export type ProposalQuery = z.infer<typeof proposalQuerySchema>;

export const proposalPageSchema = z.object({
  proposals: z.array(proposalSchema),
  total: z.int().nonnegative(),
  nextCursor: z.string().nullable(),
  /** Every tool that has proposed something the reader may see, to filter by. */
  tools: z.array(z.object({ name: toolNameSchema, title: z.string() })),
});

export type ProposalPage = z.infer<typeof proposalPageSchema>;

const count = z.int().nonnegative();

/** The figures at the top of the page and over time, of the changes the reader may see. */
export const proposalOverviewSchema = z.object({
  waiting: count,
  /** Waiting changes that run out within PROPOSAL_ENDING_DAYS. */
  endingSoon: count,
  oldestWaitingAt: timestampSchema.nullable(),
  /** The middle time from proposal to decision over the months shown, in hours. */
  medianHours: z.number().nonnegative().nullable(),
  months: z.array(
    z.object({
      /** `2026-12`, in the tenant's own time zone. */
      month: z.string(),
      proposed: count,
      made: count,
      declined: count,
      /** Withdrawn or run out. */
      dropped: count,
    }),
  ),
  /** What each agent proposed over the same months, and how much of it people made. */
  agents: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      proposed: count,
      made: count,
      declined: count,
    }),
  ),
});

export type ProposalOverview = z.infer<typeof proposalOverviewSchema>;

export const proposalDecisions = ['make', 'decline'] as const;

export const proposalDecisionInputSchema = z.strictObject({
  decision: choice(proposalDecisions, connectMessages.proposalDecision),
  note: paragraph(MAX_PROPOSAL_NOTE, connectMessages.proposalNote).optional(),
});

export type ProposalDecisionInput = z.infer<typeof proposalDecisionInputSchema>;

/** How the tenant handles proposed changes. */
export const proposalSettingsSchema = z.object({
  /** How many days a change waits for a decision before it runs out. */
  proposalDays: z.int(),
  /** Whether someone other than the member the agent acts for must make the change. */
  secondPerson: z.boolean(),
  /** How many days a settled change is kept. The audit log keeps its own record. */
  keepDays: z.int(),
  /** When the settings for agents last changed, or null while they are as shipped (ADR 0089). Left out by a server that does not report it. */
  updatedAt: timestampSchema.nullable().optional(),
});

export type ProposalSettings = z.infer<typeof proposalSettingsSchema>;

const days = (min: number, max: number, message: Parameters<typeof says>[0]) =>
  z.int(says(message)).min(min, says(message)).max(max, says(message));

export const proposalSettingsInputSchema = z.strictObject({
  proposalDays: days(1, 90, connectMessages.proposalDays),
  secondPerson: z.boolean(),
  keepDays: days(30, 2555, connectMessages.keepProposalsDays),
});

export type ProposalSettingsInput = z.infer<typeof proposalSettingsInputSchema>;

/** What a proposing tool answers an agent: that the change waits, and until when. */
export const proposedSchema = z.object({
  id: idSchema,
  state: z.literal('waiting'),
  decideBy: timestampSchema,
});

export type Proposed = z.infer<typeof proposedSchema>;

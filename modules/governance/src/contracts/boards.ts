// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Boards: a board, a committee, a panel or any other group that meets and
// decides. `kind` is the organisation's own word for the group, and a group
// may report to another, so an organisation lays out its structure as it
// sees fit. A group is archived, never deleted, so its meetings and
// decisions stay on record.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { governanceMessages } from './messages.ts';
import { choice, line, paragraphs, timestampSchema, whole } from './schemas.ts';

/** Offered when naming a group's kind. Any other word is as good. */
export const suggestedBoardKinds = ['Board', 'Committee', 'Panel', 'Working group'] as const;

/**
 * What happens when a member who has declared an interest in an
 * organisation a decision is about is recorded as voting on it: `warn` lets
 * the vote stand once the person recording it confirms it, `stop` lets the
 * member only be recorded as taking no part.
 */
export const conflictRules = ['warn', 'stop'] as const;

export type ConflictRule = (typeof conflictRules)[number];

export const conflictRuleLabels: Readonly<Record<ConflictRule, string>> = {
  warn: 'Warn, and record the vote once someone confirms it',
  stop: 'Stop: the member takes no part',
};

/** Making or changing a group. A group made without a conflict rule warns. */
export const boardInputSchema = z.strictObject({
  name: line(200, governanceMessages.boardName),
  kind: line(100, governanceMessages.boardKind),
  parentId: idSchema.nullable(),
  description: paragraphs(2000),
  quorum: whole(1, 500, governanceMessages.quorum).nullable(),
  conflictRule: choice(conflictRules, governanceMessages.conflictRule).default('warn'),
});

export type BoardInput = z.infer<typeof boardInputSchema>;

export const boardSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.string(),
  parentId: idSchema.nullable(),
  description: z.string(),
  quorum: z.int().nullable(),
  conflictRule: z.enum(conflictRules),
  archivedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Board = z.infer<typeof boardSchema>;

/** By name, archived groups last. */
export const boardListSchema = z.object({ boards: z.array(boardSchema) });

export type BoardList = z.infer<typeof boardListSchema>;

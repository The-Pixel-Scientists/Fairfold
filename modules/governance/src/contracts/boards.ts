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
import { line, paragraphs, timestampSchema, whole } from './schemas.ts';

/** Offered when naming a group's kind. Any other word is as good. */
export const suggestedBoardKinds = ['Board', 'Committee', 'Panel', 'Working group'] as const;

/** Making or changing a group. */
export const boardInputSchema = z.strictObject({
  name: line(200, governanceMessages.boardName),
  kind: line(100, governanceMessages.boardKind),
  parentId: idSchema.nullable(),
  description: paragraphs(2000),
  quorum: whole(1, 500, governanceMessages.quorum).nullable(),
});

export type BoardInput = z.infer<typeof boardInputSchema>;

export const boardSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.string(),
  parentId: idSchema.nullable(),
  description: z.string(),
  quorum: z.int().nullable(),
  archivedAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Board = z.infer<typeof boardSchema>;

/** By name, archived groups last. */
export const boardListSchema = z.object({ boards: z.array(boardSchema) });

export type BoardList = z.infer<typeof boardListSchema>;

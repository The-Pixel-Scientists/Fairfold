// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An email a member drops onto a conversation (ADR 0110), sent to them and
// not to a reply address. Reading it keeps nothing. Adding it makes it a
// message from the person the member says wrote it, marked as added from an
// email by that member, for nobody vouches for who sent it. The other side
// sees it in the portal as they see any message in the conversation.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { staffConversationDetailSchema } from './conversations.ts';

/** What the email says, and who on the application seems to have written it. */
export const conversationEmailSchema = z.strictObject({
  subject: z.string(),
  /** Null when the email does not say when it was sent. */
  sentAt: z.iso.datetime().nullable(),
  fromName: z.string().nullable(),
  fromAddress: z.string(),
  /** Whether somebody on the team sent it: it is then nobody's on the application. */
  fromTeam: z.boolean(),
  /** What its writer wrote, without the earlier emails under it. */
  body: z.string(),
  /** Everything it says, where that is more. */
  whole: z.string().nullable(),
  files: z.array(z.strictObject({ name: z.string(), bytes: z.int().nonnegative() })),
  /** Whoever works on the application and has the address it came from. */
  personId: idSchema.nullable(),
  /** The conversation here that has this email already, or null. */
  alreadyIn: idSchema.nullable(),
});

export type ConversationEmail = z.infer<typeof conversationEmailSchema>;

/** Who wrote it, and how much of it the message says: `new` is `body` and `all` is `whole`. */
const author = z.strictObject({ personId: idSchema, words: z.enum(['new', 'all']) });

export const addEmailQuerySchema = author;

export type AddEmailQuery = z.infer<typeof addEmailQuerySchema>;

/** `everyone` starts a conversation all who work on the application can read; `person` one with its writer alone. */
export const startFromEmailQuerySchema = author.extend({ with: z.enum(['everyone', 'person']) });

export type StartFromEmailQuery = z.infer<typeof startFromEmailQuerySchema>;

const staff = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.message',
  scope: 'tenant',
  method: 'POST',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
} as const;

const submission = z.strictObject({ submissionId: idSchema });

export const readConversationEmail = defineRoute({
  ...staff,
  body: { ...staff.body, keepsNothing: true },
  path: '/console/submissions/:submissionId/read-email-files',
  summary: 'Read an email from a file, and who on the submission wrote it, keeping nothing',
  params: submission,
  responses: { 200: conversationEmailSchema },
});

export const addConversationEmail = defineRoute({
  ...staff,
  idempotent: true,
  path: '/console/submissions/:submissionId/conversations/:conversationId/email-files',
  summary: 'Add an email to a conversation, as a message from whoever wrote it',
  params: submission.extend({ conversationId: idSchema }),
  query: addEmailQuerySchema,
  responses: { 201: staffConversationDetailSchema },
});

export const startConversationFromEmail = defineRoute({
  ...staff,
  idempotent: true,
  path: '/console/submissions/:submissionId/email-files',
  summary: 'Start a conversation on a submission from an email, as a message from whoever wrote it',
  params: submission,
  query: startFromEmailQuerySchema,
  responses: { 201: staffConversationDetailSchema },
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails a member drops onto a record or a grant (ADR 0110). Reading one says
// who it is between and what it seems to be about, and keeps nothing. Filing
// it takes the same file again with what the member chose, and puts it with
// the emails copied to the logging address, marked as dropped, since nobody
// vouches for who sent it. The choices are record ids, which is all a URL may
// carry (ADR 0025).

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import {
  loggedEmailDirections,
  loggedEmailMatches,
  loggedEmailPartyRoles,
  loggedEmailSchema,
} from './mail-log.ts';
import { crmMessages, says } from './messages.ts';
import { personal, timestampSchema } from './schemas.ts';

/** How many records one email can be dropped on at once. */
export const MAX_DROPPED_ON = 20;

const UUID = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const ID_LIST = new RegExp(`^${UUID}(?:,${UUID}){0,${String(MAX_DROPPED_ON - 1)}}$`);

/** Record ids in a URL, with commas between them. */
const idListSchema = z.string().regex(ID_LIST, says(crmMessages.emailRecords));

export const joinIds = (ids: readonly string[]): string => [...new Set(ids)].join(',');
export const splitIds = (ids: string | undefined): string[] =>
  ids === undefined ? [] : [...new Set(ids.toLowerCase().split(','))];

/** What an email says, who it is between, and the records it seems to be about. */
export const emailPreviewSchema = z.strictObject({
  subject: personal(z.string()),
  /** Null when the email does not say when it was sent. */
  sentAt: timestampSchema.nullable(),
  direction: z.enum(loggedEmailDirections),
  from: personal(z.strictObject({ name: z.string().nullable(), address: z.string() })),
  to: personal(z.array(z.string())),
  cc: personal(z.array(z.string())),
  body: personal(z.string()),
  bodyCut: z.boolean(),
  files: z.array(z.strictObject({ name: personal(z.string()), bytes: z.int().nonnegative() })),
  parties: z.array(
    z.strictObject({
      id: idSchema,
      kind: z.enum(['organisation', 'person']),
      name: personal(z.string()),
      role: z.enum(loggedEmailPartyRoles),
      /**
       * Whether it is about them: they wrote it, or the team wrote it to them alone, or they are
       * who that person is a contact for. Everybody else is only in it.
       */
      about: z.boolean(),
    }),
  ),
  grants: z.array(
    z.strictObject({
      applicationId: idSchema,
      label: z.string(),
      matchedBy: z.enum(loggedEmailMatches),
    }),
  ),
  /** Addresses in it, other than the team's, that nobody in the records has. */
  notInRecords: personal(z.array(z.string())),
  /** The same email, where it is filed already: filing it again adds the records chosen. */
  filedAs: idSchema.nullable(),
});

export type EmailPreview = z.infer<typeof emailPreviewSchema>;

/**
 * Whose timeline and which grants to file it on. An applicant is always added with their grant,
 * and whoever wrote it always is. Everybody else in it has it in their list of emails, chosen
 * or not, since it holds what they said or what was said of them.
 */
export const fileEmailQuerySchema = z
  .strictObject({ partyIds: idListSchema.optional(), applicationIds: idListSchema.optional() })
  .refine(
    ({ partyIds, applicationIds }) => partyIds !== undefined || applicationIds !== undefined,
    says(crmMessages.emailRecords),
  );

export type FileEmailQuery = z.infer<typeof fileEmailQuerySchema>;

const manage = {
  audience: 'console',
  module: 'crm',
  permission: 'crm.records.manage',
  scope: 'tenant',
  method: 'POST',
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
} as const;

export const readDroppedEmail = defineRoute({
  ...manage,
  body: { ...manage.body, keepsNothing: true },
  path: '/console/crm/read-email-files',
  summary: 'Read an email from a file, and suggest the records it is about, keeping nothing',
  responses: { 200: emailPreviewSchema },
});

export const fileDroppedEmail = defineRoute({
  ...manage,
  idempotent: true,
  path: '/console/crm/email-files',
  summary: 'File an email on the records and grants chosen, with its attachments',
  query: fileEmailQuerySchema,
  responses: { 201: loggedEmailSchema },
});

export const droppedEmailRoutes = { readDroppedEmail, fileDroppedEmail } as const;

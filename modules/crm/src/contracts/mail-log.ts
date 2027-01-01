// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails logged against records (#212, ADR 0062). Each funder has a logging
// address. A member of the team copies an email to it, or forwards one, and
// the email is attached to the people and organisations it is about and to
// any grant it names, with its attachments scanned and stored.
//
// The relay's route (`/public/mail-log`) is the way in: it takes the
// message, and a job logs it. The console reads and sets the address,
// shows what became of recent messages (counts and reasons only, never a
// message), reads a logged email, downloads its clean attachments and
// changes the grants it is attached to.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute, inboundMailBodySchema } from '@pixel-scientists/domain/api';
import { fileTypes } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { crmMessages, says } from './messages.ts';
import { cursorSchema, personal, timestampSchema } from './schemas.ts';

/** Why a message was not logged. */
export const mailLogProblems = [
  // The sender is not a member of the team, by the address they sent from.
  'not_a_member',
  // The message could not be read as an email.
  'unreadable',
  // No one in it is a person or organisation in the records.
  'nobody_matched',
  // Logging was switched off before the message was read.
  'logging_off',
] as const;

export type MailLogProblem = (typeof mailLogProblems)[number];

export const mailLogStatuses = ['waiting', 'logged', 'repeated', 'refused'] as const;

/** Why an attachment was not stored. */
export const attachmentRefusals = [
  'too_large',
  'type_not_allowed',
  'wrong_extension',
  'infected',
  'not_checked',
  'bad_file_name',
  'too_many',
] as const;

export type AttachmentRefusal = (typeof attachmentRefusals)[number];

/** The logging address, and what became of the messages sent to it in the last 30 days. */
export const mailLogSettingsSchema = z.strictObject({
  /** Whether the server can take logged email at all: a relay secret and a mail domain are set. */
  available: z.boolean(),
  /** The address to copy emails to; null until one is made, or while the server has no domain. */
  address: z.string().nullable(),
  enabled: z.boolean(),
  /** When the address was last changed, which the next change sends back (ADR 0089). Null until one is made. */
  updatedAt: timestampSchema.nullable(),
  /** Counts over the last 30 days. */
  lastDays: z.strictObject({
    logged: z.int().nonnegative(),
    repeated: z.int().nonnegative(),
    waiting: z.int().nonnegative(),
    refused: z.strictObject(
      Object.fromEntries(mailLogProblems.map((problem) => [problem, z.int().nonnegative()])) as {
        [P in MailLogProblem]: z.ZodInt;
      },
    ),
  }),
  /** The latest 20 messages, newest first: when, and what became of each. */
  recent: z.array(
    z.strictObject({
      receivedAt: timestampSchema,
      status: z.enum(mailLogStatuses),
      problem: z.enum(mailLogProblems).nullable(),
      emailId: idSchema.nullable(),
    }),
  ),
});

export type MailLogSettings = z.infer<typeof mailLogSettingsSchema>;

/** Switch logging on or off, and make a new address, which stops the old one working. */
export const mailLogChangeSchema = z.strictObject({
  enabled: z.boolean(),
  newAddress: z.boolean(),
});

export type MailLogChange = z.infer<typeof mailLogChangeSchema>;

export const loggedEmailDirections = ['sent', 'received'] as const;

/** `dropped` is an email a member added from a file (ADR 0110): nobody vouches for who sent it. */
export const loggedEmailSources = ['copied', 'dropped'] as const;

/** `chosen` is a person a member filed it on, whose address is not in it. */
export const loggedEmailPartyRoles = ['from', 'to', 'cc', 'organisation', 'chosen'] as const;

/** An email in a list: enough to choose it. */
export const loggedEmailSummarySchema = z.strictObject({
  id: idSchema,
  subject: personal(z.string()),
  sentAt: timestampSchema,
  direction: z.enum(loggedEmailDirections),
  from: personal(z.strictObject({ name: z.string().nullable(), address: z.string() })),
  attachments: z.int().nonnegative(),
  erased: z.boolean(),
});

export type LoggedEmailSummary = z.infer<typeof loggedEmailSummarySchema>;

export const loggedEmailPageSchema = z.strictObject({
  emails: z.array(loggedEmailSummarySchema),
  nextCursor: cursorSchema.nullable(),
});

export type LoggedEmailPage = z.infer<typeof loggedEmailPageSchema>;

export const loggedEmailMatches = ['link', 'reference', 'only_grant', 'staff'] as const;

/** One logged email, whole. */
export const loggedEmailSchema = z.strictObject({
  ...loggedEmailSummarySchema.shape,
  to: personal(z.array(z.string())),
  cc: personal(z.array(z.string())),
  body: personal(z.string()),
  /** The body was longer than Fairfold keeps, and was cut. */
  bodyCut: z.boolean(),
  source: z.enum(loggedEmailSources),
  loggedBy: z.strictObject({ id: idSchema, name: personal(z.string()).nullable() }),
  loggedAt: timestampSchema,
  files: z.array(
    z.strictObject({
      position: z.int().nonnegative(),
      name: personal(z.string()),
      /** Null when the attachment was not stored. */
      fileId: idSchema.nullable(),
      refusal: z.enum(attachmentRefusals).nullable(),
    }),
  ),
  parties: z.array(
    z.strictObject({
      id: idSchema,
      kind: z.enum(['organisation', 'person']),
      name: personal(z.string()),
      role: z.enum(loggedEmailPartyRoles),
    }),
  ),
  grants: z.array(
    z.strictObject({
      applicationId: idSchema,
      /** The grant's name, or null if it cannot be read. */
      label: z.string().nullable(),
      matchedBy: z.enum(loggedEmailMatches),
    }),
  ),
  /** When the grants were last chosen, or the email logged, which a change to them sends back (ADR 0089). */
  grantsUpdatedAt: timestampSchema,
});

export type LoggedEmail = z.infer<typeof loggedEmailSchema>;

/** The grants an email is attached to, all of them: any left out is taken off. */
export const loggedEmailGrantsSchema = z.strictObject({
  applicationIds: z
    .array(idSchema)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, says(crmMessages.listedOnce)),
});

export type LoggedEmailGrants = z.infer<typeof loggedEmailGrantsSchema>;

/** A page of a list of emails: the cursor alone. */
export const loggedEmailQuerySchema = z.strictObject({ cursor: cursorSchema.optional() });

export type LoggedEmailQuery = z.infer<typeof loggedEmailQuerySchema>;

const read = {
  audience: 'console',
  module: 'crm',
  permission: 'crm.records.read',
  scope: 'tenant',
} as const;

const settings = { ...read, permission: 'crm.mail_log.manage' } as const;

const email = { params: z.strictObject({ emailId: idSchema }) } as const;

export const getMailLog = defineRoute({
  ...settings,
  method: 'GET',
  path: '/console/crm/mail-log',
  summary: 'Read the logging address and what became of recent emails sent to it',
  responses: { 200: mailLogSettingsSchema },
});

export const changeMailLog = defineRoute({
  ...settings,
  method: 'PUT',
  refusesStale: true,
  path: '/console/crm/mail-log',
  stepUp: true,
  summary: 'Switch email logging on or off, or make a new logging address',
  body: mailLogChangeSchema,
  responses: { 200: mailLogSettingsSchema },
});

export const listPartyEmails = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/crm/parties/:partyId/emails',
  summary: 'List the emails logged against a person or an organisation, newest first',
  params: z.strictObject({ partyId: idSchema }),
  query: loggedEmailQuerySchema,
  responses: { 200: loggedEmailPageSchema },
});

export const listGrantEmails = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/crm/grants/:applicationId/emails',
  summary: 'List the emails logged against a grant, newest first',
  params: z.strictObject({ applicationId: idSchema }),
  query: loggedEmailQuerySchema,
  responses: { 200: loggedEmailPageSchema },
});

export const getLoggedEmail = defineRoute({
  ...read,
  ...email,
  method: 'GET',
  path: '/console/crm/emails/:emailId',
  summary: 'Read a logged email',
  responses: { 200: loggedEmailSchema },
});

export const downloadLoggedEmailFile = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/crm/emails/:emailId/files/:fileId',
  summary: "Download a logged email's attachment, recording the read",
  params: z.strictObject({ emailId: idSchema, fileId: idSchema }),
  responses: { 200: { raw: fileTypes } },
});

export const setLoggedEmailGrants = defineRoute({
  ...read,
  ...email,
  permission: 'crm.records.manage',
  method: 'PUT',
  refusesStale: true,
  path: '/console/crm/emails/:emailId/grants',
  summary: 'Choose the grants a logged email is attached to',
  body: loggedEmailGrantsSchema,
  responses: { 200: loggedEmailSchema },
});

/** The relay's route: the secret is its authority, and every outcome answers 202 alike. */
export const receiveLoggedEmail = defineRoute({
  audience: 'public',
  module: 'crm',
  permission: null,
  scope: null,
  inboundMail: true,
  method: 'POST',
  path: '/public/mail-log',
  summary: 'Take an email copied to a logging address, from the mail relay',
  body: inboundMailBodySchema,
  responses: { 202: null },
});

export const mailLogRoutes = {
  getMailLog,
  changeMailLog,
  listPartyEmails,
  listGrantEmails,
  getLoggedEmail,
  downloadLoggedEmailFile,
  setLoggedEmailGrants,
} as const;

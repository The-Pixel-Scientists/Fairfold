// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each side sees of an application's conversations (ADR 0096). Each
// view is its own strict shape. The applicant's side never sees a member's
// name, who else a message was emailed to, or an email staff have yet to
// add: only that a conversation is with them alone.

import { idSchema } from '@pixel-scientists/domain';
import { fileTypes } from '@pixel-scientists/domain/files';
import {
  applicantMessageSchema,
  messageBodySchema,
  messageSubjectSchema,
  staffMessageSchema,
} from '@pixel-scientists/domain/notes';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { variationRequestSchema } from '../variation-requests/routes.ts';

/** The line at the top of an email a reply is written above; what is below it is not kept. */
export const REPLY_MARKER = '----- Write your reply above this line -----';

/** What Fairfold started a conversation about; null when a person did. */
export const conversationTopics = ['report', 'decision', 'agreement'] as const;

export type ConversationTopic = (typeof conversationTopics)[number];

/** Why an attachment of an email was not kept, as the scan or the email's reader says. */
export const emailedFileRefusals = [
  'too_large',
  'type_not_allowed',
  'wrong_extension',
  'infected',
  'not_checked',
  'bad_file_name',
  'too_many',
] as const;

/** An attachment of an email: a file to download, or why there is none. */
export const emailedFileSchema = z.strictObject({
  name: z.string(),
  file: z
    .strictObject({ id: idSchema, type: z.enum(fileTypes), bytes: z.int().positive() })
    .nullable(),
  refusal: z.enum(emailedFileRefusals).nullable(),
});

export type EmailedFile = z.infer<typeof emailedFileSchema>;

const conversation = {
  id: idSchema,
  subject: z.string(),
  about: z.enum(conversationTopics).nullable(),
  startedAt: z.iso.datetime(),
  lastMessageAt: z.iso.datetime(),
  messageCount: z.int().min(0),
  unreadCount: z.int().min(0),
};

/** `justYou` marks a conversation the funder has with the caller alone. */
export const applicantConversationSchema = z.strictObject({
  ...conversation,
  justYou: z.boolean(),
});

export type ApplicantConversation = z.infer<typeof applicantConversationSchema>;

/** The conversations the caller is in, the one with the newest message first. */
export const applicantConversationListSchema = z.strictObject({
  conversations: z.array(applicantConversationSchema),
  unreadCount: z.int().min(0),
});

export type ApplicantConversationList = z.infer<typeof applicantConversationListSchema>;

export const applicantConversationMessageSchema = z.strictObject({
  ...applicantMessageSchema.shape,
  byEmail: z.boolean(),
  /** When its writer sent it, where the funder added it from an email they were sent; null for any other. */
  addedByFunder: z.iso.datetime().nullable(),
  /** The address that email came from, where it is not the one the person here has; otherwise null. */
  fromOtherAddress: z.string().nullable(),
  files: z.array(emailedFileSchema),
});

export type ApplicantConversationMessage = z.infer<typeof applicantConversationMessageSchema>;

/** One conversation, its messages oldest first. */
export const applicantConversationDetailSchema = z.strictObject({
  ...applicantConversationSchema.shape,
  messages: z.array(applicantConversationMessageSchema),
});

export type ApplicantConversationDetail = z.infer<typeof applicantConversationDetailSchema>;

const personNameSchema = z.strictObject({ personId: idSchema, name: z.string().nullable() });

/** `with` is the one person a conversation is with, or null for everyone on the application. */
export const staffConversationSchema = z.strictObject({
  ...conversation,
  with: personNameSchema.nullable(),
  /** Emails that came back to it and wait for staff to add or set aside. */
  heldCount: z.int().min(0),
});

export type StaffConversation = z.infer<typeof staffConversationSchema>;

/** Somebody who works on the application. One with no address reads messages in the portal alone. */
export const conversationPersonSchema = z.strictObject({
  ...personNameSchema.shape,
  part: z.enum(['applicant', 'colleague']),
  hasEmail: z.boolean(),
});

export type ConversationPerson = z.infer<typeof conversationPersonSchema>;

export const staffConversationListSchema = z.strictObject({
  /** Whose application it is, for the page's name and way back, and whether it is a grant yet. */
  applicant: z.string(),
  awarded: z.boolean(),
  conversations: z.array(staffConversationSchema),
  unreadCount: z.int().min(0),
  heldCount: z.int().min(0),
  /** Whom a new conversation can be with, the applicant first. */
  people: z.array(conversationPersonSchema),
  /** Whether this server takes replies by email, or only in the portal. */
  repliesByEmail: z.boolean(),
});

export type StaffConversationList = z.infer<typeof staffConversationListSchema>;

/** How many conversations a page of the messages waiting has. */
export const WAITING_PAGE_SIZE = 50;

/** `officer` keeps to the applications and grants the caller looks after. */
export const waitingConversationQuerySchema = z.strictObject({
  officer: z.literal('me').optional(),
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,3}$/)
    .optional(),
});

export type WaitingConversationQuery = z.infer<typeof waitingConversationQuerySchema>;

/** A conversation somebody on the team should open: whose it is, and why. Never a word of it. */
export const waitingConversationSchema = z.strictObject({
  id: idSchema,
  submissionId: idSchema,
  subject: z.string(),
  /** The one person it is with, or null for everyone on the application. */
  with: personNameSchema.nullable(),
  applicant: z.string(),
  programme: z.string(),
  /** Messages from the applicant's side that nobody on the team has opened. */
  unreadCount: z.int().min(0),
  /** Emails that wait for staff to add or set aside. */
  heldCount: z.int().min(0),
  /** When the oldest of them came. */
  waitingSince: z.iso.datetime(),
  /** The grant's case officer, or the submission's owner before there is one. */
  officer: z.strictObject({ membershipId: idSchema, name: z.string().nullable() }).nullable(),
});

export type WaitingConversation = z.infer<typeof waitingConversationSchema>;

/** The conversations waiting across every application and grant, the longest waiting first. */
export const waitingConversationListSchema = z.strictObject({
  conversations: z.array(waitingConversationSchema),
  /** How many conversations wait in all, and on what the caller looks after. */
  counts: z.strictObject({ all: z.int().min(0), mine: z.int().min(0) }),
  page: z.int().min(1),
  pages: z.int().min(1),
});

export type WaitingConversationList = z.infer<typeof waitingConversationListSchema>;

/** Whom a message was emailed to, and how that went. */
export const messageDeliverySchema = z.strictObject({
  name: z.string().nullable(),
  status: z.enum(['queued', 'sent', 'failed']),
});

export type MessageDelivery = z.infer<typeof messageDeliverySchema>;

export const staffConversationMessageSchema = z.strictObject({
  ...staffMessageSchema.shape,
  /** The address an emailed message came from; null for one written in the portal or console. */
  fromAddress: z.string().nullable(),
  /** Set when a member added it from an email file (ADR 0110): who, and when the email was sent. */
  dropped: z.strictObject({ by: z.string().nullable(), emailedAt: z.iso.datetime() }).nullable(),
  files: z.array(emailedFileSchema),
  emailedTo: z.array(messageDeliverySchema),
  /** What it asked to change, each answered on its own. */
  changes: z.array(variationRequestSchema),
});

export type StaffConversationMessage = z.infer<typeof staffConversationMessageSchema>;

/**
 * Why an email was held: the relay could not vouch for its sender, it came from an address nobody
 * in the conversation has, a program such as an out-of-office reply sent it, or it held no words.
 */
export const heldReasons = ['not_vouched', 'other_sender', 'automatic_reply', 'empty'] as const;

export type HeldReason = (typeof heldReasons)[number];

export const heldEmailSchema = z.strictObject({
  id: idSchema,
  receivedAt: z.iso.datetime(),
  fromName: z.string().nullable(),
  fromAddress: z.string(),
  /** Whose reply address it was sent to, and so whose message it becomes if staff add it. */
  repliesFor: z.string().nullable(),
  reason: z.enum(heldReasons),
  body: z.string(),
  files: z.array(emailedFileSchema),
});

export type HeldEmail = z.infer<typeof heldEmailSchema>;

export const staffConversationDetailSchema = z.strictObject({
  ...staffConversationSchema.shape,
  /** What the amounts in its messages' changes are in. */
  currency: currencySchema,
  messages: z.array(staffConversationMessageSchema),
  held: z.array(heldEmailSchema),
});

export type StaffConversationDetail = z.infer<typeof staffConversationDetailSchema>;

export const sendMessageInputSchema = z.strictObject({ body: messageBodySchema });

export type SendMessageInput = z.input<typeof sendMessageInputSchema>;

/** An applicant's conversation is with the funder, and everyone on the application sees it. */
export const startApplicantConversationInputSchema = z.strictObject({
  subject: messageSubjectSchema,
  body: messageBodySchema,
});

export type StartApplicantConversationInput = z.input<typeof startApplicantConversationInputSchema>;

/** Whether the email carries the message's words, or only says that one is waiting. */
const wordsInEmail = z.boolean();

export const sendStaffMessageInputSchema = z.strictObject({
  body: messageBodySchema,
  wordsInEmail,
});

export type SendStaffMessageInput = z.input<typeof sendStaffMessageInputSchema>;

/** `personId` is one person who works on the application, or null for all of them. */
export const startStaffConversationInputSchema = z.strictObject({
  subject: messageSubjectSchema,
  personId: idSchema.nullable(),
  body: messageBodySchema,
  wordsInEmail,
});

export type StartStaffConversationInput = z.input<typeof startStaffConversationInputSchema>;

/** `add` puts a held email in the conversation as that person's message; `discard` sets it aside for good. */
export const decideHeldEmailInputSchema = z.strictObject({ decision: z.enum(['add', 'discard']) });

export type DecideHeldEmailInput = z.input<typeof decideHeldEmailInputSchema>;

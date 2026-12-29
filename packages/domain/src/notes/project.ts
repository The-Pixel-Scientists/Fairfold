// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each audience sees of notes and messages (ADR 0004, ADR 0030). Each
// view is built field by field as a new object, so a property added to a
// record later never reaches a response by accident.
//
// - Notes are for staff alone. Every other audience gets nothing.
// - The applicant's side sees who among them wrote each message, and the
//   funder's messages as the funder's, never which member wrote one: no
//   staff name or id.
// - Staff see who wrote each message on either side.
// - Either side sees which messages no person wrote (ADR 0096).
// - Reviewers, blind or not, and any other audience get nothing: a message
//   or note can name the applicant, so blind review cannot show either.

import { z } from 'zod';

import type { ProjectionAudience } from '../forms/audience.ts';
import { idSchema } from '../id.ts';
import {
  messageSides,
  type MemberName,
  type MessageRecord,
  type MessageSide,
  type NoteRecord,
  type ThreadRecord,
} from './records.ts';

export const memberNameSchema = z.strictObject({
  membershipId: idSchema,
  name: z.string().nullable(),
});

export const noteViewSchema = z.strictObject({
  id: idSchema,
  body: z.string(),
  author: memberNameSchema,
  mentions: z.array(memberNameSchema),
  createdAt: z.iso.datetime(),
});

export type NoteView = z.infer<typeof noteViewSchema>;

/**
 * `unread` marks a message from the other side since the caller's side last read the thread, and
 * `automatic` one that no person wrote. `authorName` is set on their own side's messages only.
 */
export const applicantMessageSchema = z.strictObject({
  id: idSchema,
  side: z.enum(messageSides),
  automatic: z.boolean(),
  /** Whether the caller wrote it. */
  mine: z.boolean(),
  authorName: z.string().nullable(),
  body: z.string(),
  sentAt: z.iso.datetime(),
  unread: z.boolean(),
});

export type ApplicantMessage = z.infer<typeof applicantMessageSchema>;

/** `authorName` is the member or person who wrote it, or null when they have no name. */
export const staffMessageSchema = applicantMessageSchema.omit({ mine: true });

export type StaffMessage = z.infer<typeof staffMessageSchema>;

function member({ membershipId, name }: MemberName): MemberName {
  return { membershipId, name };
}

/** A note for staff; nothing for anyone else. */
export function projectNote(note: NoteRecord, audience: ProjectionAudience): NoteView | null {
  if (audience !== 'staff') return null;
  return {
    id: note.id,
    body: note.body,
    author: member(note.author),
    mentions: note.mentions.map(member),
    createdAt: note.createdAt.toISOString(),
  };
}

type Reader =
  | { readonly audience: 'applicant'; readonly readAt: Date | null; readonly personId: string }
  | { readonly audience: 'staff'; readonly readAt: Date | null };

/** A message as `reader` sees it, given when their side last read the thread. */
export function projectMessage(
  message: MessageRecord,
  reader: Extract<Reader, { audience: 'applicant' }>,
): ApplicantMessage;
export function projectMessage(
  message: MessageRecord,
  reader: Extract<Reader, { audience: 'staff' }>,
): StaffMessage;
export function projectMessage(
  message: MessageRecord,
  reader: Reader,
): ApplicantMessage | StaffMessage {
  const { audience, readAt } = reader;
  const view: StaffMessage = {
    id: message.id,
    side: message.side,
    automatic: message.authorId === null,
    authorName: audience === 'staff' || message.side === 'applicant' ? message.authorName : null,
    body: message.body,
    sentAt: message.createdAt.toISOString(),
    unread: message.side !== audience && (readAt === null || message.createdAt > readAt),
  };
  if (audience === 'staff') return view;
  return { ...view, mine: message.side === 'applicant' && message.authorId === reader.personId };
}

/** How many of a thread's messages are unread on one side, against its own last-read time. */
export function unreadCount(thread: ThreadRecord, audience: MessageSide): number {
  const readAt = audience === 'staff' ? thread.staffReadAt : thread.applicantReadAt;
  return thread.messages.filter(
    (message) => message.side !== audience && (readAt === null || message.createdAt > readAt),
  ).length;
}

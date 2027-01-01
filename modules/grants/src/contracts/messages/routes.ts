// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Conversations between the people on an application and the funder
// (ADR 0004, ADR 0030, ADR 0096): platform threads that grants links through
// `grants.application_message`, any number on an application, each with a
// subject and each with everyone who works on it or with one of them.
//
// The rules:
// - everyone who works on an application reads, writes to and marks read the
//   conversations it has with them all, and the ones with them alone, under
//   `grants.applications.apply` and `own_application`. One with somebody
//   else answers 404, whoever asks, the applicant included. Members with
//   `grants.applications.read` do the same as the funder, anywhere in the
//   tenant. Conversations open once the application is submitted: on a
//   draft both sides answer 404, since staff never see a draft;
// - the side comes from the route's audience and the author from the
//   session (rule 6); no body names either;
// - unread state is per side: each side has its own last-read time, set by
//   the database when that side marks the conversation read, and each
//   response counts unread messages for the caller's side only;
// - the applicant's side sees funder messages as from the funder, never the
//   member's name or id (conversations.ts);
// - no reviewer route exists: a message can name the applicant;
// - a funder message is free text a person writes. It carries nothing from a
//   decision, and releasing one stays its own named action (rule 8);
// - sending records `grants.application.message_sent`, and each staff read
//   of a conversation `grants.application.messages_viewed`, a sensitive read
//   (rule 4). Both are recorded against the application id, so their subject
//   is the applicant (ADR 0027); the message id and side go in the changes.
//   Never a subject, a body or a name;
// - a funder message is emailed to each person it is with (ADR 0033,
//   ADR 0096), with its words unless the member keeps them out. The job's
//   payload is an outbox row id, so no event or payload ever holds text;
// - an email that comes back and cannot be taken as the person's own waits
//   in the conversation until staff add it or set it aside, once;
// - a member may add an email they were sent themselves (dropped.ts).

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import {
  addConversationEmail,
  readConversationEmail,
  startConversationFromEmail,
} from './dropped.ts';
import {
  applicantConversationDetailSchema,
  applicantConversationListSchema,
  decideHeldEmailInputSchema,
  sendMessageInputSchema,
  sendStaffMessageInputSchema,
  staffConversationDetailSchema,
  staffConversationListSchema,
  startApplicantConversationInputSchema,
  startStaffConversationInputSchema,
  waitingConversationListSchema,
  waitingConversationQuerySchema,
} from './conversations.ts';

const mine = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
} as const;

const staff = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

/** Anything that reaches an applicant, or decides what they are shown as having written. */
const writes = { ...staff, permission: 'grants.applications.message' } as const;

const application = z.strictObject({ applicationId: idSchema });

const submission = z.strictObject({ submissionId: idSchema });

const myConversation = z.strictObject({ applicationId: idSchema, conversationId: idSchema });

const conversation = z.strictObject({ submissionId: idSchema, conversationId: idSchema });

/** The file's bytes, in the type found when it was scanned. */
const fileBytes = { 200: { raw: fileTypes } } as const;

export const listApplicantConversations = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/conversations',
  summary: "List the conversations on one of the caller's applications that they are in",
  params: application,
  responses: { 200: applicantConversationListSchema },
});

export const startApplicantConversation = defineRoute({
  ...mine,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/conversations',
  summary: "Start a conversation with the funder about one of the caller's applications",
  params: application,
  body: startApplicantConversationInputSchema,
  responses: { 201: applicantConversationDetailSchema },
});

export const getApplicantConversation = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/conversations/:conversationId',
  summary: 'Read one of the conversations the caller is in',
  params: myConversation,
  responses: { 200: applicantConversationDetailSchema },
});

export const sendApplicantMessage = defineRoute({
  ...mine,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/conversations/:conversationId/messages',
  summary: 'Send the funder a message in a conversation the caller is in',
  params: myConversation,
  body: sendMessageInputSchema,
  responses: { 201: applicantConversationDetailSchema },
});

export const markApplicantConversationRead = defineRoute({
  ...mine,
  method: 'POST',
  path: '/portal/applications/:applicationId/conversations/:conversationId/read',
  summary: "Mark a conversation as read on the applicant's side",
  params: myConversation,
  responses: { 204: null },
});

export const downloadApplicantConversationFile = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/applications/:applicationId/conversations/:conversationId/files/:fileId',
  summary: 'Download a file somebody emailed to a conversation the caller is in',
  params: myConversation.extend({ fileId: idSchema }),
  responses: fileBytes,
});

export const listStaffConversations = defineRoute({
  ...staff,
  method: 'GET',
  path: '/console/submissions/:submissionId/conversations',
  summary: 'List the conversations on a submission, and whom a new one can be with',
  params: submission,
  responses: { 200: staffConversationListSchema },
});

export const startStaffConversation = defineRoute({
  ...writes,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/conversations',
  summary: 'Start a conversation, as the funder, with everyone on a submission or one of them',
  params: submission,
  body: startStaffConversationInputSchema,
  responses: { 201: staffConversationDetailSchema },
});

export const getStaffConversation = defineRoute({
  ...staff,
  method: 'GET',
  path: '/console/submissions/:submissionId/conversations/:conversationId',
  summary: 'Read a conversation on a submission, recording the read',
  params: conversation,
  responses: { 200: staffConversationDetailSchema },
});

export const sendStaffMessage = defineRoute({
  ...writes,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/conversations/:conversationId/messages',
  summary: 'Send a message in a conversation, as the funder',
  params: conversation,
  body: sendStaffMessageInputSchema,
  responses: { 201: staffConversationDetailSchema },
});

export const markStaffConversationRead = defineRoute({
  ...staff,
  method: 'POST',
  path: '/console/submissions/:submissionId/conversations/:conversationId/read',
  summary: "Mark a conversation as read on the funder's side",
  params: conversation,
  responses: { 204: null },
});

export const downloadStaffConversationFile = defineRoute({
  ...staff,
  method: 'GET',
  path: '/console/submissions/:submissionId/conversations/:conversationId/files/:fileId',
  summary: 'Download a file somebody emailed to a conversation, recording the read',
  params: conversation.extend({ fileId: idSchema }),
  responses: fileBytes,
});

export const decideHeldEmail = defineRoute({
  ...writes,
  method: 'PUT',
  path: '/console/submissions/:submissionId/conversations/:conversationId/emails/:emailId',
  summary: 'Add a held email to its conversation, or set it aside',
  params: conversation.extend({ emailId: idSchema }),
  body: decideHeldEmailInputSchema,
  responses: { 200: staffConversationDetailSchema },
});

export const listWaitingConversations = defineRoute({
  ...staff,
  method: 'GET',
  path: '/console/waiting-conversations',
  summary: 'List the conversations with new messages or held emails, across every submission',
  query: waitingConversationQuerySchema,
  responses: { 200: waitingConversationListSchema },
});

export const messageRoutes = {
  listApplicantConversations,
  startApplicantConversation,
  getApplicantConversation,
  sendApplicantMessage,
  markApplicantConversationRead,
  downloadApplicantConversationFile,
  listStaffConversations,
  startStaffConversation,
  getStaffConversation,
  sendStaffMessage,
  markStaffConversationRead,
  downloadStaffConversationFile,
  decideHeldEmail,
  readConversationEmail,
  addConversationEmail,
  startConversationFromEmail,
  listWaitingConversations,
} as const;

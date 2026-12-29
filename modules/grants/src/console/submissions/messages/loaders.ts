// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the conversation screens read and send. Reading a conversation is an
// audited read, so one is only fetched when the member opens it; the list of
// them is not. A message carries its words alone: the side and author come
// from the session.

import { apiBasePath, call, upload } from '@pixel-scientists/domain/api';

import {
  addConversationEmail,
  decideHeldEmail,
  downloadStaffConversationFile,
  getStaffConversation,
  listStaffConversations,
  listWaitingConversations,
  markStaffConversationRead,
  readConversationEmail,
  sendStaffMessage,
  startConversationFromEmail,
  startStaffConversation,
} from '../../../contracts/index.ts';
import type {
  AddEmailQuery,
  SendStaffMessageInput,
  StartFromEmailQuery,
  StartStaffConversationInput,
  WaitingConversationQuery,
} from '../../../contracts/index.ts';

/** Which conversation, on which submission. */
export interface Place {
  readonly submissionId: string;
  readonly conversationId: string;
}

type Again = Readonly<{ idempotencyKey: string }>;

export const loadConversations = (submissionId: string) =>
  call(listStaffConversations, { params: { submissionId } });

/** The conversations waiting across every submission; none of their words, so this is not audited. */
export const loadWaiting = (query: WaitingConversationQuery) =>
  call(listWaitingConversations, { query });

export const loadConversation = (params: Place) => call(getStaffConversation, { params });

export const markRead = (params: Place) => call(markStaffConversationRead, { params });

/** `again` is the key a lost attempt sent, so trying again starts one conversation. */
export const startConversation = (
  submissionId: string,
  body: StartStaffConversationInput,
  again: Again,
) => call(startStaffConversation, { params: { submissionId }, body }, again);

export const postMessage = (params: Place, body: SendStaffMessageInput, again: Again) =>
  call(sendStaffMessage, { params, body }, again);

export const decideHeld = (params: Place, emailId: string, decision: 'add' | 'discard') =>
  call(decideHeldEmail, { params: { ...params, emailId }, body: { decision } });

/** Reads an email from a file. The server keeps none of it. */
export const readEmail = (submissionId: string, file: File) =>
  upload(readConversationEmail, { params: { submissionId } }, file);

export const addEmail = (params: Place, file: File, query: AddEmailQuery, again: Again) =>
  upload(addConversationEmail, { params, query }, file, again);

export const startFromEmail = (
  submissionId: string,
  file: File,
  query: StartFromEmailQuery,
  again: Again,
) => upload(startConversationFromEmail, { params: { submissionId }, query }, file, again);

/** Where a file somebody emailed downloads from. Made from ids: its name never goes in an address. */
export const fileHref = ({ submissionId, conversationId }: Place, fileId: string): string =>
  `${apiBasePath}${downloadStaffConversationFile.path
    .replace(':submissionId', encodeURIComponent(submissionId))
    .replace(':conversationId', encodeURIComponent(conversationId))
    .replace(':fileId', encodeURIComponent(fileId))}`;

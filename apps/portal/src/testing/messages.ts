// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: the API's answers for one application's conversations, built
// through the contracts, keeping one as the real API does. Not part of the app.

import {
  applicantConversationDetailSchema,
  applicantConversationListSchema,
  applicantConversationMessageSchema,
} from '@pixel-scientists/grants/contracts';
import type {
  ApplicantConversation,
  ApplicantConversationMessage,
} from '@pixel-scientists/grants/contracts';

import { problem } from './api.ts';
import type { Reply } from './api.ts';
import { created, ok } from './party.ts';

export const CONVERSATION_ID = '00000000-0000-4000-8000-00000000c001';
/** The one a person starts. */
export const STARTED_ID = '00000000-0000-4000-8000-00000000c002';

let counter = 0;

export function message(
  overrides: Partial<ApplicantConversationMessage> = {},
): ApplicantConversationMessage {
  counter += 1;
  const side = overrides.side ?? 'staff';
  return applicantConversationMessageSchema.parse({
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    side,
    automatic: false,
    mine: side === 'applicant',
    authorName: side === 'applicant' ? 'Amara Okafor' : null,
    body: 'Hello.',
    sentAt: '2026-11-03T10:15:00.000Z',
    unread: false,
    byEmail: false,
    addedByFunder: null,
    fromOtherAddress: null,
    files: [],
    ...overrides,
  });
}

export interface MessageServer {
  messages: ApplicantConversationMessage[];
  /** The body of each message it accepted. */
  sends: string[];
  /** The subject and words of each conversation it started. */
  starts: { subject: string; body: string }[];
  marked: () => number;
  handlers: Record<string, (body: unknown) => Reply>;
}

/** The conversation routes of one application, with one conversation that starts with `start`, or none. */
export function messageServer(
  applicationId: string,
  start: readonly ApplicantConversationMessage[] = [],
  about: Partial<ApplicantConversation> = {},
): MessageServer {
  const base = `/portal/applications/${applicationId}/conversations`;
  const one = `${base}/${CONVERSATION_ID}`;
  let marks = 0;
  const server: MessageServer = {
    messages: [...start],
    sends: [],
    starts: [],
    marked: () => marks,
    handlers: {},
  };
  const summary = (messages: readonly ApplicantConversationMessage[], id = CONVERSATION_ID) => ({
    id,
    subject: 'Your start date',
    about: null,
    startedAt: '2026-11-02T09:00:00.000Z',
    lastMessageAt: messages.at(-1)?.sentAt ?? '2026-11-02T09:00:00.000Z',
    messageCount: messages.length,
    unreadCount: messages.filter(({ unread }) => unread).length,
    justYou: false,
    ...about,
  });
  const detail = () =>
    applicantConversationDetailSchema.parse({
      ...summary(server.messages),
      messages: server.messages,
    });
  server.handlers = {
    [`GET ${base}`]: () => {
      const conversations = server.messages.length === 0 ? [] : [summary(server.messages)];
      return ok(
        applicantConversationListSchema.parse({
          conversations,
          unreadCount: conversations.reduce((sum, { unreadCount }) => sum + unreadCount, 0),
        }),
      );
    },
    [`POST ${base}`]: (body) => {
      const start = body as { subject: string; body: string };
      server.starts.push(start);
      const messages = [message({ side: 'applicant', body: start.body })];
      return created(
        applicantConversationDetailSchema.parse({
          ...summary(messages, STARTED_ID),
          subject: start.subject,
          messages,
        }),
      );
    },
    [`GET ${one}`]: () => ok(detail()),
    [`POST ${one}/read`]: () => {
      marks += 1;
      server.messages = server.messages.map((item) => ({ ...item, unread: false }));
      return { status: 204 };
    },
    [`POST ${one}/messages`]: (body) => {
      const { body: text } = body as { body: string };
      server.sends.push(text);
      const sent = message({ side: 'applicant', body: text, sentAt: '2026-11-04T09:00:00.000Z' });
      server.messages = [...server.messages, sent];
      return created(detail());
    },
  };
  return server;
}

export const noConversations = (applicationId: string): Record<string, Reply> => ({
  [`GET /portal/applications/${applicationId}/conversations`]: problem(404, 'Not found.'),
});

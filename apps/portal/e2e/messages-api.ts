// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the portal's conversation routes for the specs: one
// application, whose first conversation keeps what is sent and clears what is
// marked read, and to which another can be added, as the real API does. Give
// `handlers` to stubApply as `more`.

import { problem } from './auth-api.ts';
import type { Handler } from './auth-api.ts';

interface Message {
  id: string;
  side: 'applicant' | 'staff';
  automatic: boolean;
  mine: boolean;
  authorName: string | null;
  body: string;
  sentAt: string;
  unread: boolean;
  byEmail: boolean;
  addedByFunder: string | null;
  fromOtherAddress: string | null;
  files: { name: string; file: object | null; refusal: string | null }[];
}

export interface MessagesStub {
  handlers: Record<string, Handler>;
  /** The body of each message it accepted. */
  sends: string[];
  /** The subject and words of each conversation it started. */
  starts: { subject: string; body: string }[];
  /** How many times the conversation was marked read. */
  marked: () => number;
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The conversation that holds the messages the stub starts with. */
export const CONVERSATION_ID = uuid(9001);
export const SUBJECT = 'Your start date';

let counter = 0;

export function message(overrides: Partial<Message> = {}): Message {
  counter += 1;
  const mine = overrides.side === 'applicant';
  return {
    id: uuid(counter),
    side: 'staff',
    automatic: false,
    mine,
    authorName: mine ? 'Amara Okafor' : null,
    body: 'Hello.',
    sentAt: '2026-11-03T10:15:00.000Z',
    unread: false,
    byEmail: false,
    addedByFunder: null,
    fromOtherAddress: null,
    files: [],
    ...overrides,
  };
}

/** The conversation routes of one application, with one conversation that starts with `start`, or none. */
export function stubMessages(applicationId: string, ...start: Message[]): MessagesStub {
  const path = `/portal/applications/${applicationId}/conversations`;
  const one = `${path}/${CONVERSATION_ID}`;
  let messages = start;
  let marks = 0;
  const sends: string[] = [];
  const starts: { subject: string; body: string }[] = [];
  const summary = () => ({
    id: CONVERSATION_ID,
    subject: SUBJECT,
    about: null,
    startedAt: '2026-11-03T10:15:00.000Z',
    lastMessageAt: messages.at(-1)?.sentAt ?? '2026-11-03T10:15:00.000Z',
    messageCount: messages.length,
    unreadCount: messages.filter(({ unread }) => unread).length,
    justYou: false,
  });
  const detail = () => ({ ...summary(), messages });
  const handlers: Record<string, Handler> = {
    [`GET ${path}`]: () => {
      const conversations = messages.length === 0 ? [] : [summary()];
      return {
        status: 200,
        body: {
          conversations,
          unreadCount: conversations.reduce((sum, { unreadCount }) => sum + unreadCount, 0),
        },
      };
    },
    [`POST ${path}`]: (body) => {
      const started = body as { subject: string; body: string };
      starts.push(started);
      messages = [message({ side: 'applicant', body: started.body })];
      return { status: 201, body: { ...detail(), subject: started.subject } };
    },
    [`GET ${one}`]: () =>
      messages.length === 0 ? problem(404, 'Not found.') : { status: 200, body: detail() },
    [`POST ${one}/read`]: () => {
      marks += 1;
      messages = messages.map((item) => ({ ...item, unread: false }));
      return { status: 204 };
    },
    [`POST ${one}/messages`]: (body) => {
      const { body: text } = body as { body: string };
      sends.push(text);
      const sent = message({ side: 'applicant', body: text, sentAt: '2026-11-04T09:00:00.000Z' });
      messages = [...messages, sent];
      return { status: 201, body: detail() };
    },
  };
  return { handlers, sends, starts, marked: () => marks };
}

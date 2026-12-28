// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { projectionAudiences, type ProjectionAudience } from '../forms/audience.ts';
import {
  applicantMessageSchema,
  noteViewSchema,
  projectMessage,
  projectNote,
  staffMessageSchema,
  unreadCount,
} from './project.ts';
import type { MessageRecord, NoteRecord, ThreadRecord } from './records.ts';

const THREAD = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const MEMBER = '0b7c4a1e-5d2f-4c8e-9a3b-6f1d2e4c8a90';
const PERSON = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';
const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 10, minute));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const note: NoteRecord = {
  id: id(1),
  body: 'Budget looks light on staff costs.',
  author: { membershipId: MEMBER, name: 'Sam Patel' },
  mentions: [{ membershipId: id(9), name: null }],
  createdAt: at(0),
};

function message(n: number, side: 'applicant' | 'staff', minute: number): MessageRecord {
  return {
    id: id(n),
    threadId: THREAD,
    side,
    body: `Message ${n}`,
    authorId: side === 'staff' ? MEMBER : PERSON,
    authorName: side === 'staff' ? 'Sam Patel' : 'Jo Bell',
    createdAt: at(minute),
  };
}

// The applicant last read at 10:05 and staff at 10:15.
const thread: ThreadRecord = {
  subject: 'Your grant',
  messages: [
    message(1, 'applicant', 1),
    message(2, 'staff', 4),
    message(3, 'staff', 10),
    message(4, 'applicant', 12),
    message(5, 'applicant', 20),
  ],
  applicantReadAt: at(5),
  staffReadAt: at(15),
};

/** Every value in a view, flattened, to search for what must not be there. */
function values(view: unknown): string {
  return JSON.stringify(view);
}

describe('projectNote', () => {
  it('shows a note to staff, built afresh', () => {
    const smuggled = {
      ...note,
      tenantId: id(7),
      mentions: [{ membershipId: id(9), name: null, roles: [] }],
    };
    const view = projectNote(smuggled, 'staff');
    expect(noteViewSchema.parse(view)).toEqual({
      id: id(1),
      body: note.body,
      author: { membershipId: MEMBER, name: 'Sam Patel' },
      mentions: [{ membershipId: id(9), name: null }],
      createdAt: '2026-12-02T10:00:00.000Z',
    });
    expect(view?.author).not.toBe(note.author);
  });

  it.each(projectionAudiences.filter((audience) => audience !== 'staff'))(
    'shows the %s nothing',
    (audience) => {
      expect(projectNote(note, audience)).toBeNull();
    },
  );

  it('shows an unknown audience nothing', () => {
    expect(projectNote(note, 'admin' as ProjectionAudience)).toBeNull();
  });
});

const applicantReader = { audience: 'applicant', readAt: at(5), personId: PERSON } as const;
const staffReader = { audience: 'staff', readAt: at(15) } as const;

describe('projectMessage', () => {
  it('shows the applicant funder messages with no staff name or id, unread on their side only', () => {
    const view = thread.messages.map((m) => projectMessage(m, applicantReader));
    for (const each of view) expect(applicantMessageSchema.parse(each)).toEqual(each);
    expect(view.map(({ side, unread }) => [side, unread])).toEqual([
      ['applicant', false],
      ['staff', false],
      ['staff', true],
      ['applicant', false],
      ['applicant', false],
    ]);
    expect(values(view)).not.toContain('Sam Patel');
    for (const id of [MEMBER, PERSON, THREAD]) expect(values(view)).not.toContain(id);
  });

  it('tells the applicant which messages are their own, and names a colleague', () => {
    const colleague = { ...message(6, 'applicant', 30), authorId: id(8), authorName: 'Ana Ruiz' };
    expect(projectMessage(message(1, 'applicant', 1), applicantReader).mine).toBe(true);
    expect(projectMessage(colleague, applicantReader)).toMatchObject({
      mine: false,
      authorName: 'Ana Ruiz',
    });
    expect(projectMessage(message(2, 'staff', 4), applicantReader).mine).toBe(false);
  });

  it('shows staff who wrote each message, with no ids', () => {
    const view = thread.messages.map((m) => projectMessage(m, staffReader));
    for (const each of view) expect(staffMessageSchema.parse(each)).toEqual(each);
    expect(view.map(({ authorName, unread }) => [authorName, unread])).toEqual([
      ['Jo Bell', false],
      ['Sam Patel', false],
      ['Sam Patel', false],
      ['Jo Bell', false],
      ['Jo Bell', true],
    ]);
    for (const id of [MEMBER, PERSON]) expect(values(view)).not.toContain(id);
  });

  it('marks a message no person wrote as automatic, on both sides', () => {
    const sent = { ...message(6, 'staff', 40), authorId: null, authorName: null };
    expect(projectMessage(sent, staffReader)).toMatchObject({ automatic: true, authorName: null });
    expect(projectMessage(sent, applicantReader)).toMatchObject({ automatic: true, unread: true });
    expect(projectMessage(message(2, 'staff', 4), staffReader).automatic).toBe(false);
  });

  it('builds each message afresh, so an unknown property never survives', () => {
    const smuggled = { ...message(6, 'staff', 40), tenantId: id(7), decision: 'awarded' };
    const shared = ['authorName', 'automatic', 'body', 'id', 'sentAt', 'side', 'unread'];
    expect(Object.keys(projectMessage(smuggled, staffReader)).sort()).toEqual(shared);
    expect(Object.keys(projectMessage(smuggled, applicantReader)).sort()).toEqual(
      [...shared, 'mine'].sort(),
    );
  });
});

describe('unreadCount', () => {
  it("counts the other side's messages since each side last read", () => {
    expect(unreadCount(thread, 'applicant')).toBe(1);
    expect(unreadCount(thread, 'staff')).toBe(1);
  });

  it('counts everything from the other side when a side has never read', () => {
    const unread = { ...thread, applicantReadAt: null, staffReadAt: null };
    expect(unreadCount(unread, 'applicant')).toBe(2);
    expect(unreadCount(unread, 'staff')).toBe(3);
  });

  it("leaves the other side's count alone when one side reads", () => {
    const staffRead = { ...thread, staffReadAt: at(30) };
    expect(unreadCount(staffRead, 'staff')).toBe(0);
    expect(unreadCount(staffRead, 'applicant')).toBe(1);
  });
});

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a board pack carries before the meeting's own business (#327): the
// last meeting and its minutes, the decisions its committees took since
// then, and the delegated authority that needs renewing.

import { describe, expect, it } from 'vitest';

import { paragraphs, sinceLastMeeting, type PackContext, type PackSection } from './pack.ts';

const BOARD = '00000000-0000-4000-8000-000000000001';
const COMMITTEE = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';

const context = (change: Partial<PackContext> = {}): PackContext => ({
  meeting: { heldOn: '2027-01-14' },
  board: { id: BOARD, parentId: null },
  previous: {
    title: 'Autumn board meeting',
    heldOn: '2026-10-08',
    status: 'held',
    minutes: 'The board agreed the autumn round.',
    minutesApprovedAt: null,
  },
  committees: [
    {
      board: { id: COMMITTEE, name: 'Grants committee' },
      decisions: [
        { title: 'Shortlist for the winter round', outcome: 'Agreed', decidedOn: '2026-12-09' },
        { title: 'Before the last board', outcome: 'Agreed', decidedOn: '2026-09-30' },
        { title: 'After this board', outcome: 'Agreed', decidedOn: '2027-02-01' },
        { title: 'Reminder before the round closes', outcome: 'Agreed', decidedOn: '2026-11-02' },
      ],
    },
  ],
  rules: [
    {
      duty: 'Approve an award of up to £15,000',
      holderKind: 'board',
      holder: COMMITTEE,
      holderName: 'Grants committee',
      endsOn: '2027-01-31',
    },
    {
      duty: 'Release a payment run',
      holderKind: 'role',
      holder: 'finance_officer',
      holderName: 'Finance officer',
      endsOn: '2027-03-01',
    },
    {
      duty: 'Approve a variation',
      holderKind: 'board',
      holder: OTHER,
      holderName: 'Audit committee',
      endsOn: '2027-12-31',
    },
    {
      duty: 'Approve a grant of any amount',
      holderKind: 'board',
      holder: BOARD,
      holderName: 'Board of trustees',
      endsOn: null,
    },
  ],
  ...change,
});

const section = (sections: PackSection[], heading: string) =>
  sections.find((candidate) => candidate.heading === heading);

describe('a board pack, before the meeting’s own business', () => {
  it('gives the last meeting’s draft minutes to approve', () => {
    const last = section(sinceLastMeeting(context()), 'The last meeting');
    expect(last?.blocks).toEqual([
      { type: 'paragraph', text: 'Autumn board meeting, Thursday 8 October 2026.' },
      { type: 'heading', level: 3, text: 'Draft minutes, to approve at this meeting' },
      { type: 'paragraph', text: 'The board agreed the autumn round.' },
    ]);
  });

  it('says when the last minutes were approved, or that none are written', () => {
    const base = context().previous;
    if (base === null) throw new Error('The context has a last meeting.');
    const approved = sinceLastMeeting(
      context({ previous: { ...base, minutesApprovedAt: '2026-10-20T09:00:00.000Z' } }),
    );
    expect(section(approved, 'The last meeting')?.blocks).toContainEqual({
      type: 'paragraph',
      text: 'Minutes approved on 20 October 2026.',
    });
    // Approved at half past midnight in a British summer: the day is the funder's, not UTC's.
    const lateEvening = sinceLastMeeting(
      context({
        previous: {
          ...base,
          minutesApprovedAt: '2026-07-14T23:30:00.000Z',
          minutesApprovedOn: '2026-07-15',
        },
      }),
    );
    expect(section(lateEvening, 'The last meeting')?.blocks).toContainEqual({
      type: 'paragraph',
      text: 'Minutes approved on 15 July 2026.',
    });
    const none = sinceLastMeeting(context({ previous: { ...base, minutes: '' } }));
    expect(section(none, 'The last meeting')?.blocks).toContainEqual({
      type: 'paragraph',
      text: 'No minutes are written for it yet.',
    });
    const first = sinceLastMeeting(context({ previous: null }));
    expect(section(first, 'The last meeting')?.blocks).toEqual([
      { type: 'paragraph', text: "This is the group's first recorded meeting." },
    ]);
  });

  it('lists what each committee decided since the last meeting, oldest first', () => {
    const reports = section(sinceLastMeeting(context()), 'Decisions of committees');
    expect(reports?.blocks).toEqual([
      {
        type: 'paragraph',
        text: 'What the groups that report to this one decided from 8 October 2026 to the day of this meeting.',
      },
      { type: 'heading', level: 3, text: 'Grants committee' },
      {
        type: 'table',
        header: ['Date', 'Decision', 'Outcome'],
        rows: [
          ['2 November 2026', 'Reminder before the round closes', 'Agreed'],
          ['9 December 2026', 'Shortlist for the winter round', 'Agreed'],
        ],
      },
    ]);
  });

  it('says so when the committees decided nothing, and leaves the section out for a group with none', () => {
    const quiet = sinceLastMeeting(
      context({
        committees: [{ board: { id: COMMITTEE, name: 'Grants committee' }, decisions: [] }],
      }),
    );
    expect(section(quiet, 'Decisions of committees')?.blocks).toContainEqual({
      type: 'paragraph',
      text: 'They recorded no decisions in that time.',
    });
    expect(section(sinceLastMeeting(context({ committees: [] })), 'Decisions of committees')).toBe(
      undefined,
    );
  });

  it('gives the top group every rule ending within 90 days of the meeting, soonest first', () => {
    const ending = section(sinceLastMeeting(context()), 'Delegated authority ending');
    expect(ending?.blocks).toEqual([
      {
        type: 'paragraph',
        text: 'Authority that ends by 14 April 2027, to renew or let lapse. Once it ends, no one may approve under it.',
      },
      {
        type: 'table',
        header: ['What is approved', 'Held by', 'Holds until'],
        rows: [
          ['Approve an award of up to £15,000', 'Grants committee', '31 January 2027'],
          ['Release a payment run', 'Finance officer', '1 March 2027'],
        ],
      },
    ]);
  });

  it('gives a committee only the rules it or its own committees hold', () => {
    const committee = sinceLastMeeting(
      context({ board: { id: COMMITTEE, parentId: BOARD }, committees: [] }),
    );
    expect(section(committee, 'Delegated authority ending')?.blocks[1]).toMatchObject({
      rows: [['Approve an award of up to £15,000', 'Grants committee', '31 January 2027']],
    });
    const none = sinceLastMeeting(
      context({ board: { id: OTHER, parentId: BOARD }, committees: [] }),
    );
    expect(section(none, 'Delegated authority ending')).toBe(undefined);
  });
});

describe('free text in a pack', () => {
  it('becomes one paragraph a line, with no control character left in it', () => {
    expect(paragraphs('Quorate.\n\nThree awards\tapproved.\r\nClosed at 9.\r')).toEqual([
      { type: 'paragraph', text: 'Quorate.' },
      { type: 'paragraph', text: 'Three awards approved.' },
      { type: 'paragraph', text: 'Closed at 9.' },
    ]);
    expect(paragraphs(' \n ')).toEqual([]);
  });

  it('sets a line too long for one paragraph as more than one', () => {
    const blocks = paragraphs('a'.repeat(25_000));
    expect(blocks.map((block) => (block.type === 'paragraph' ? block.text.length : 0))).toEqual([
      10_000, 10_000, 5_000,
    ]);
  });
});

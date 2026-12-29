// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A meeting's board pack, built from live data when someone asks for it
// (issue #121): the meeting and who sits on the group that day, the agenda
// with its notes, and each decision taken or to be taken at the meeting,
// with the organisations it is about and how the vote fell. Since #327 it
// also carries what a board works through before its own business: the
// group's last meeting and its minutes (draft ones to approve, or approved),
// the decisions its committees took since then, and the delegated authority
// it holds or gave that ends within 90 days of the meeting. It reads as the
// caller, so row-level security keeps it to the tenant, and it answers the
// pack as plain text sections the platform's renderer sets as a PDF. It
// holds no minutes until they are approved, names nobody's declared
// interest beyond the fact of one, and writes nothing. The API adds any
// figures another tool holds and renders it.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay, type FormatCountry } from '@pixel-scientists/domain/platform';
import {
  DELEGATION_WARNING_DAYS,
  voteChoiceLabels,
  type Board,
  type Decision,
  type DelegationRule,
  type Meeting,
} from '../contracts/index.ts';
import { boardHandlers } from './boards.ts';
import type { Args, GovernanceDependencies } from './context.ts';
import { decisionHandlers } from './decisions.ts';
import { delegationHandlers } from './delegations.ts';
import { meetingHandlers, type MeetingParams } from './meetings.ts';
import { memberHandlers } from './members.ts';

/** One block of a pack, as the platform's document model takes it. */
export type PackBlock =
  | { readonly type: 'heading'; readonly level: 3 | 4; readonly text: string }
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | {
      readonly type: 'table';
      readonly header: readonly string[];
      readonly rows: readonly (readonly string[])[];
    };

export interface PackSection {
  readonly heading: string;
  readonly blocks: readonly PackBlock[];
}

export interface MeetingPack {
  readonly title: string;
  readonly sections: readonly PackSection[];
  /** The date of the meeting, for the file's name. */
  readonly heldOn: string;
  /** The organisations the meeting's decisions are about, for figures another tool holds. */
  readonly organisationIds: readonly string[];
}

const STATUS = { planned: 'Planned', held: 'Held', cancelled: 'Cancelled' } as const;

/** "Tuesday 1 December 2026", from an ISO date, with no time zone in it. */
export const packDay = (isoDate: string, country?: FormatCountry): string =>
  formatDay(isoDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, country);

/**
 * Free text as paragraphs, one per line: a pack holds no control character, so the line breaks of
 * minutes, notes and decisions become paragraphs and anything else becomes a space.
 */
export const paragraphs = (text: string): PackBlock[] =>
  text
    .split(/\r\n|\r|\n/u)
    .map((line) => line.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim())
    .filter((line) => line !== '')
    // A paragraph holds 20,000 characters at most, so a longer line is set as more than one.
    .flatMap((line) => line.match(/[\s\S]{1,10000}/gu) ?? [])
    .map((line) => ({ type: 'paragraph', text: line }));

const nameOf = (name: string | null) => name ?? 'Name not on record';

function decisionBlocks(decision: Decision): PackBlock[] {
  const blocks: PackBlock[] = [{ type: 'heading', level: 3, text: decision.title }];
  blocks.push({ type: 'paragraph', text: `Outcome: ${decision.outcome}` });
  if (decision.subjects.length > 0) {
    blocks.push({
      type: 'paragraph',
      text: `About: ${decision.subjects.map(({ name }) => name ?? 'an organisation').join(', ')}`,
    });
  }
  blocks.push(...paragraphs(decision.text));
  if (decision.votes !== null) {
    const { for: votesFor, against, abstained } = decision.votes;
    blocks.push({
      type: 'paragraph',
      text: `Votes: ${String(votesFor)} for, ${String(against)} against, ${String(abstained)} abstained`,
    });
  }
  if (decision.namedVotes.length > 0) {
    blocks.push({
      type: 'table',
      header: ['Member', 'Vote', 'Declared interest'],
      rows: decision.namedVotes.map((vote) => [
        nameOf(vote.personName),
        voteChoiceLabels[vote.choice],
        vote.declaredInterest ? 'Yes' : 'No',
      ]),
    });
  }
  return blocks;
}

const DAY = 86_400_000;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** How far back a group's first meeting looks for its committees' decisions. */
const FIRST_MEETING_LOOKBACK_DAYS = 365;

/** What a pack's "since the last meeting" sections are made from. */
export interface PackContext {
  /** The country its dates are written for: the funder's. */
  readonly formats?: FormatCountry;
  readonly meeting: Pick<Meeting, 'heldOn'>;
  readonly board: Pick<Board, 'id' | 'parentId'>;
  /** The group's latest meeting before this one that was not cancelled, if any. */
  readonly previous:
    | (Pick<Meeting, 'title' | 'heldOn' | 'status' | 'minutes' | 'minutesApprovedAt'> & {
        /** The day its minutes were approved where the funder is, `YYYY-MM-DD`; UTC's when left out. */
        readonly minutesApprovedOn?: string;
      })
    | null;
  /** The groups that report to this one, each with its decisions, latest first. */
  readonly committees: readonly {
    readonly board: Pick<Board, 'id' | 'name'>;
    readonly decisions: readonly Pick<Decision, 'title' | 'outcome' | 'decidedOn'>[];
  }[];
  /** Every delegation rule, with who holds it. */
  readonly rules: readonly Pick<
    DelegationRule,
    'duty' | 'holderKind' | 'holder' | 'holderName' | 'endsOn'
  >[];
}

/** The last meeting: when it was, and its minutes, to approve here or as approved. */
function lastMeetingSection(
  previous: PackContext['previous'],
  formats: FormatCountry | undefined,
): PackSection {
  if (previous === null) {
    return {
      heading: 'The last meeting',
      blocks: [{ type: 'paragraph', text: "This is the group's first recorded meeting." }],
    };
  }
  const blocks: PackBlock[] = [
    { type: 'paragraph', text: `${previous.title}, ${packDay(previous.heldOn, formats)}.` },
  ];
  if (previous.minutesApprovedAt !== null) {
    blocks.push(
      {
        type: 'paragraph',
        text: `Minutes approved on ${formatDay(previous.minutesApprovedOn ?? previous.minutesApprovedAt.slice(0, 10), undefined, formats)}.`,
      },
      ...paragraphs(previous.minutes),
    );
  } else if (paragraphs(previous.minutes).length > 0) {
    blocks.push(
      { type: 'heading', level: 3, text: 'Draft minutes, to approve at this meeting' },
      ...paragraphs(previous.minutes),
    );
  } else {
    blocks.push({ type: 'paragraph', text: 'No minutes are written for it yet.' });
  }
  return { heading: 'The last meeting', blocks };
}

/**
 * The sections a group reads before its own business: its last meeting, what
 * its committees decided since then, and the delegated authority that needs
 * renewing. Pure, so a test can read every case without a database.
 */
export function sinceLastMeeting(context: PackContext): PackSection[] {
  const { meeting, board, previous, committees, rules, formats } = context;
  const shortDay = (date: string) => formatDay(date, undefined, formats);
  const from = previous?.heldOn ?? addDays(meeting.heldOn, -FIRST_MEETING_LOOKBACK_DAYS);
  const sections = [lastMeetingSection(previous, formats)];

  const reports = committees.flatMap(({ board: committee, decisions }) => {
    const since = decisions
      .filter(({ decidedOn }) => decidedOn > from && decidedOn <= meeting.heldOn)
      .toSorted((a, b) => a.decidedOn.localeCompare(b.decidedOn));
    return since.length === 0
      ? []
      : [
          { type: 'heading' as const, level: 3 as const, text: committee.name },
          {
            type: 'table' as const,
            header: ['Date', 'Decision', 'Outcome'],
            rows: since.map((decision) => [
              shortDay(decision.decidedOn),
              decision.title,
              decision.outcome,
            ]),
          },
        ];
  });
  if (committees.length > 0) {
    sections.push({
      heading: 'Decisions of committees',
      blocks: [
        {
          type: 'paragraph',
          text: `What the groups that report to this one decided from ${shortDay(from)} to the day of this meeting.`,
        },
        ...(reports.length === 0
          ? [{ type: 'paragraph' as const, text: 'They recorded no decisions in that time.' }]
          : reports),
      ],
    });
  }

  // A group renews what it holds and what it gave its committees; the top group renews everything.
  const holders = new Set([board.id, ...committees.map((committee) => committee.board.id)]);
  const until = addDays(meeting.heldOn, DELEGATION_WARNING_DAYS);
  const ending = rules
    .filter(
      (rule) =>
        rule.endsOn !== null &&
        rule.endsOn <= until &&
        (board.parentId === null || (rule.holderKind === 'board' && holders.has(rule.holder))),
    )
    .toSorted((a, b) => (a.endsOn ?? '').localeCompare(b.endsOn ?? ''));
  if (ending.length > 0) {
    sections.push({
      heading: 'Delegated authority ending',
      blocks: [
        {
          type: 'paragraph',
          text: `Authority that ends by ${shortDay(until)}, to renew or let lapse. Once it ends, no one may approve under it.`,
        },
        {
          type: 'table',
          header: ['What is approved', 'Held by', 'Holds until'],
          rows: ending.map((rule) => [
            rule.duty,
            rule.holderName,
            shortDay(rule.endsOn ?? meeting.heldOn),
          ]),
        },
      ],
    });
  }
  return sections;
}

export function packHandlers(deps: GovernanceDependencies) {
  const meetings = meetingHandlers(deps);
  const boards = boardHandlers(deps);
  const members = memberHandlers(deps);
  const decisions = decisionHandlers(deps);
  const delegations = delegationHandlers(deps);

  /** The group's latest meeting before this one, not cancelled, with its minutes. */
  async function previousMeeting(
    { tx, context }: Args<MeetingParams>,
    meeting: Meeting,
  ): Promise<Meeting | null> {
    const params = { boardId: meeting.boardId };
    const listed = await meetings.listMeetings({ tx, context, input: { params } });
    const before = listed.meetings.find(
      (row) => row.id !== meeting.id && row.status !== 'cancelled' && row.heldOn < meeting.heldOn,
    );
    return before === undefined
      ? null
      : meetings.getMeeting({ tx, context, input: { params: { meetingId: before.id } } });
  }

  async function meetingPack({ tx, context, input }: Args<MeetingParams>): Promise<MeetingPack> {
    const meeting = await meetings.getMeeting({ tx, context, input });
    const params = { boardId: meeting.boardId };
    const board = await boards.getBoard({ tx, context, input: { params } });
    const seats = (await members.listMembers({ tx, context, input: { params } })).members.filter(
      (seat) =>
        (seat.startedOn === null || seat.startedOn <= meeting.heldOn) &&
        (seat.endedOn === null || seat.endedOn >= meeting.heldOn),
    );
    const taken = (
      await decisions.listDecisions({ tx, context, input: { params } })
    ).decisions.filter((decision) => decision.meetingId === meeting.id);

    const committeeBoards = (
      await boards.listBoards({ tx, context, input: undefined })
    ).boards.filter((group) => group.parentId === board.id && group.archivedAt === null);
    const formats = await funderFormats(tx);
    const previous = await previousMeeting({ tx, context, input }, meeting);
    const since = sinceLastMeeting({
      formats,
      meeting,
      board,
      // The day the minutes were approved is the funder's own, not UTC's.
      previous:
        previous === null || previous.minutesApprovedAt === null
          ? previous
          : {
              ...previous,
              minutesApprovedOn: await funderToday(tx, new Date(previous.minutesApprovedAt)),
            },
      committees: await Promise.all(
        committeeBoards.map(async (committee) => ({
          board: committee,
          decisions: (
            await decisions.listDecisions({
              tx,
              context,
              input: { params: { boardId: committee.id } },
            })
          ).decisions,
        })),
      ),
      rules: (await delegations.listDelegationRules({ tx, context, input: undefined })).rules,
    });

    const details = [
      `Date: ${packDay(meeting.heldOn, formats)}`,
      ...(meeting.location === '' ? [] : [`Place: ${meeting.location}`]),
      `Status: ${STATUS[meeting.status]}`,
      ...(board.quorum === null ? [] : [`Quorum: ${String(board.quorum)}`]),
    ];
    const sections: PackSection[] = [
      {
        heading: 'The meeting',
        blocks: [
          { type: 'paragraph', text: `${board.name} (${board.kind})` },
          { type: 'list', ordered: false, items: details },
        ],
      },
      {
        heading: 'Members',
        blocks:
          seats.length === 0
            ? [{ type: 'paragraph', text: 'No members are recorded for this date.' }]
            : [
                {
                  type: 'table',
                  header: ['Name', 'Role'],
                  rows: seats.map((seat) => [nameOf(seat.personName), seat.role]),
                },
              ],
      },
      ...since,
      {
        heading: 'Agenda',
        blocks:
          meeting.agenda.length === 0
            ? [{ type: 'paragraph', text: 'No agenda items yet.' }]
            : [
                { type: 'list', ordered: true, items: meeting.agenda.map(({ title }) => title) },
                ...meeting.agenda.flatMap((item, index): PackBlock[] =>
                  paragraphs(item.notes).length === 0
                    ? []
                    : [
                        { type: 'heading', level: 3, text: `${String(index + 1)}. ${item.title}` },
                        ...paragraphs(item.notes),
                      ],
                ),
              ],
      },
      {
        heading: 'Decisions',
        blocks:
          taken.length === 0
            ? [{ type: 'paragraph', text: 'No decisions are recorded for this meeting yet.' }]
            : taken.flatMap(decisionBlocks),
      },
    ];
    if (meeting.minutesApprovedAt !== null && paragraphs(meeting.minutes).length > 0) {
      sections.push({
        heading: 'Approved minutes',
        blocks: paragraphs(meeting.minutes),
      });
    }
    return {
      title: `${board.name}: ${meeting.title}`,
      sections,
      heldOn: meeting.heldOn,
      organisationIds: [
        ...new Set(taken.flatMap((decision) => decision.subjects.map(({ id }) => id))),
      ],
    };
  }

  return { meetingPack };
}

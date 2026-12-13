// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A meeting's board pack, built from live data when someone asks for it
// (issue #121): the meeting and who sits on the group that day, the agenda
// with its notes, and each decision taken or to be taken at the meeting,
// with the organisations it is about and how the vote fell. It reads as the
// caller, so row-level security keeps it to the tenant, and it answers the
// pack as plain text sections the platform's renderer sets as a PDF. It
// holds no minutes until they are approved, names nobody's declared
// interest beyond the fact of one, and writes nothing. The API adds any
// figures another tool holds and renders it.

import { voteChoiceLabels, type Decision } from '../contracts/index.ts';
import { boardHandlers } from './boards.ts';
import type { Args, GovernanceDependencies } from './context.ts';
import { decisionHandlers } from './decisions.ts';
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
export function packDay(isoDate: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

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
  if (decision.text !== '') blocks.push({ type: 'paragraph', text: decision.text });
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

export function packHandlers(deps: GovernanceDependencies) {
  const meetings = meetingHandlers(deps);
  const boards = boardHandlers(deps);
  const members = memberHandlers(deps);
  const decisions = decisionHandlers(deps);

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

    const details = [
      `Date: ${packDay(meeting.heldOn)}`,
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
      {
        heading: 'Agenda',
        blocks:
          meeting.agenda.length === 0
            ? [{ type: 'paragraph', text: 'No agenda items yet.' }]
            : [
                { type: 'list', ordered: true, items: meeting.agenda.map(({ title }) => title) },
                ...meeting.agenda.flatMap((item, index): PackBlock[] =>
                  item.notes === ''
                    ? []
                    : [
                        { type: 'heading', level: 3, text: `${String(index + 1)}. ${item.title}` },
                        { type: 'paragraph', text: item.notes },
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
    if (meeting.minutesApprovedAt !== null && meeting.minutes !== '') {
      sections.push({
        heading: 'Approved minutes',
        blocks: [{ type: 'paragraph', text: meeting.minutes }],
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

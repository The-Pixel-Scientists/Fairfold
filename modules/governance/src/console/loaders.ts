// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';

import {
  getBoard,
  getMeeting,
  listBoards,
  listDecisions,
  listDelegationHolders,
  listDelegationRules,
  listMeetings,
} from '../contracts/index.ts';

export const loadBoards = () => call(listBoards, {});

/** A group with every group (for the one it reports to), its meetings and its decisions. */
export async function loadBoardPage(boardId: string) {
  const params = { boardId };
  const [board, { boards }, { meetings }, { decisions }] = await Promise.all([
    call(getBoard, { params }),
    loadBoards(),
    call(listMeetings, { params }),
    call(listDecisions, { params }),
  ]);
  return { board, boards, meetings, decisions };
}

export type BoardPageData = Awaited<ReturnType<typeof loadBoardPage>>;

/** A meeting with its group and the decisions made at it. */
export async function loadMeetingPage(meetingId: string) {
  const meeting = await call(getMeeting, { params: { meetingId } });
  const params = { boardId: meeting.boardId };
  const [board, { decisions }] = await Promise.all([
    call(getBoard, { params }),
    call(listDecisions, { params }),
  ]);
  return {
    meeting,
    board,
    decisions: decisions.filter((decision) => decision.meetingId === meetingId),
  };
}

export type MeetingPageData = Awaited<ReturnType<typeof loadMeetingPage>>;

/** The delegation rules, and who a rule can be held by for a member who may set them. */
export async function loadDelegations(withHolders: boolean) {
  const [{ rules }, holders] = await Promise.all([
    call(listDelegationRules, {}),
    withHolders ? call(listDelegationHolders, {}) : null,
  ]);
  return { rules, holders };
}

export type DelegationsData = Awaited<ReturnType<typeof loadDelegations>>;

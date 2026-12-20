// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to.

import { call } from '@pixel-scientists/domain/api';

import {
  getBoard,
  getBoardAttendance,
  getGovernanceOverview,
  getMeeting,
  getMeetingAttendance,
  listBoards,
  listDecisions,
  listDelegationHolders,
  listDelegationRules,
  listInterests,
  listMeetings,
  listMembers,
  listTermsEnding,
} from '../contracts/index.ts';

export const loadBoards = () => call(listBoards, {});

/** The groups, the next meetings and those still to finish, and the open seats whose term of office ends soon or has ended. */
export async function loadLanding() {
  const [{ boards }, { seats }, overview] = await Promise.all([
    loadBoards(),
    call(listTermsEnding, {}),
    call(getGovernanceOverview, {}),
  ]);
  return { boards, seats, overview };
}

/** A group with every group (for the one it reports to), its members, its meetings and its decisions. */
export async function loadBoardPage(boardId: string) {
  const params = { boardId };
  const [board, { boards }, { members }, { meetings }, { decisions }, attendance] =
    await Promise.all([
      call(getBoard, { params }),
      loadBoards(),
      call(listMembers, { params }),
      call(listMeetings, { params }),
      call(listDecisions, { params }),
      call(getBoardAttendance, { params }),
    ]);
  return { board, boards, members, meetings, decisions, attendance };
}

export type BoardPageData = Awaited<ReturnType<typeof loadBoardPage>>;

/** A meeting with its group, the group's members and the decisions made at it. */
export async function loadMeetingPage(meetingId: string) {
  const meeting = await call(getMeeting, { params: { meetingId } });
  const params = { boardId: meeting.boardId };
  const [board, { members }, { decisions }, attendance] = await Promise.all([
    call(getBoard, { params }),
    call(listMembers, { params }),
    call(listDecisions, { params }),
    call(getMeetingAttendance, { params: { meetingId } }),
  ]);
  return {
    meeting,
    board,
    members,
    attendance,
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

/** The register of interests. Each read is recorded in the audit log. */
export const loadInterests = () => call(listInterests, {});

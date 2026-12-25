// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The trustees' pages, inside the funder's address (#394, ADR 0069). The
// invitation email links to BOARD_JOIN_PATH and the emails about a decision
// to BOARD_PROPOSAL_PATH, so those addresses never change.

export const BOARD_PATH = '/board';
export const BOARD_JOIN_PATH = '/board/join';
export const BOARD_MEETINGS_PATH = '/board/meetings';
export const BOARD_MEETING_PATH = '/board/meetings/:meetingId';
export const BOARD_DECISIONS_PATH = '/board/decisions';
export const BOARD_PROPOSALS_PATH = '/board/proposals';
export const BOARD_PROPOSAL_PATH = '/board/proposals/:proposalId';
export const BOARD_POLICIES_PATH = '/board/policies';
export const BOARD_POLICY_PATH = '/board/policies/:policyId';
export const BOARD_INTERESTS_PATH = '/board/interests';

export const boardMeetingPath = (meetingId: string) => `${BOARD_MEETINGS_PATH}/${meetingId}`;
export const boardProposalPath = (proposalId: string) => `${BOARD_PROPOSALS_PATH}/${proposalId}`;
export const boardPolicyPath = (policyId: string) => `${BOARD_POLICIES_PATH}/${policyId}`;

/** An address with its filters, leaving out what is not set. */
export function addressOf(
  path: string,
  query: Readonly<Record<string, string | undefined>>,
): string {
  const set = Object.entries(query).flatMap(([key, value]) =>
    value === undefined || value === '' ? [] : [[key, value]],
  );
  return set.length === 0 ? path : `${path}?${new URLSearchParams(set).toString()}`;
}

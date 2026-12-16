// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the governance pages, inside the organisation's address.

export const GOVERNANCE_PATH = '/governance';
export const DELEGATIONS_PATH = '/governance/delegations';
export const INTERESTS_PATH = '/governance/interests';
export const REGISTER_PATH = '/governance/decisions';

export const boardPath = (boardId: string) => `/governance/${boardId}`;
export const meetingPath = (meetingId: string) => `/governance/meetings/${meetingId}`;

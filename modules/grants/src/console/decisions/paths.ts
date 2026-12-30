// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the decision pages, inside the funder's address. All but
// the organisation's own list of reasons belong to a round.

/** The organisation's reasons for giving no award, and how often each is given. */
export const DECISION_REASONS_PATH = '/decision-reasons';

/** The same, opened on one round's figures. */
export const roundReasonsPath = (roundId: string) => `${DECISION_REASONS_PATH}?roundId=${roundId}`;

export const decisionsPath = (roundId: string) => `/rounds/${roundId}/decisions`;

export const releasePath = (roundId: string) => `/rounds/${roundId}/decisions/release`;

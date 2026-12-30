// SPDX-License-Identifier: AGPL-3.0-or-later

export const FUNDS_PATH = '/funds';
export const NEW_FUND_PATH = '/funds/new';
export const BUDGETS_PATH = '/funds/budgets';
export const AWARDS_PATH = '/funds/awards';
export const MOVES_PATH = '/funds/moves';
export const NEW_MOVE_PATH = '/funds/moves/new';
export const CHARGES_PATH = '/funds/charges';
export const SETTINGS_PATH = '/funds/settings';

export const fundPath = (fundId: string) => `${FUNDS_PATH}/${fundId}`;
export const changeFundPath = (fundId: string) => `${fundPath(fundId)}/change`;
export const statementPath = (fundId: string) => `${fundPath(fundId)}/statement`;
export const awardFundsPath = (awardId: string) => `${AWARDS_PATH}/${awardId}`;
export const movePath = (moveId: string) => `${MOVES_PATH}/${moveId}`;

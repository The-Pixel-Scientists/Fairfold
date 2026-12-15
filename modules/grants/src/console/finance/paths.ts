// SPDX-License-Identifier: AGPL-3.0-or-later

/** The commitment schedule, under the funder's address. */
export const COMMITMENTS_PATH = '/commitments';

/** The grants register, under the funder's address. */
export const GRANTS_PATH = '/grants';

/** One grant's page, by its submission's id. */
export const grantPath = (submissionId: string) => `${GRANTS_PATH}/${submissionId}`;

export const dashboardPath = (roundId: string) => `/rounds/${roundId}/dashboard`;
export const programmeDashboardPath = (programmeId: string) =>
  `/programmes/${programmeId}/dashboard`;

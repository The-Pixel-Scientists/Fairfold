// SPDX-License-Identifier: AGPL-3.0-or-later

/** The commitment schedule, under the funder's address. */
export const COMMITMENTS_PATH = '/commitments';

/** The grants register, under the funder's address. */
export const GRANTS_PATH = '/grants';

/** How every live grant is doing. */
export const GRANT_PROGRESS_PATH = '/grant-progress';

/** How many applications are started and not sent, in each open round. */
export const UNDER_WAY_PATH = '/applications-under-way';

/** One grant's page, by its submission's id. */
export const grantPath = (submissionId: string) => `${GRANTS_PATH}/${submissionId}`;

export const dashboardPath = (roundId: string) => `/rounds/${roundId}/dashboard`;
export const programmeDashboardPath = (programmeId: string) =>
  `/programmes/${programmeId}/dashboard`;

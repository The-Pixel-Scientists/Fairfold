// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the impact pages, inside the funder's address.

export const IMPACT_PATH = '/impact';
export const NEW_FRAMEWORK_PATH = '/impact/new';

/** A submission's page in Fairfold Grants, which a result from a grantee's report links to. */
export const submissionPath = (applicationId: string) => `/submissions/${applicationId}`;

export const frameworkPath = (frameworkId: string) => `/impact/${frameworkId}`;
export const editFrameworkPath = (frameworkId: string) => `/impact/${frameworkId}/edit`;
export const rollupPath = (frameworkId: string) => `/impact/${frameworkId}/roll-up`;

// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the impact pages, inside the funder's address.

export const IMPACT_PATH = '/impact';
export const NEW_FRAMEWORK_PATH = '/impact/new';

/** A submission's page in Grants, which a result from a grantee's report links to. */
export const submissionPath = (applicationId: string) => `/submissions/${applicationId}`;

/** A project's page in Activities, which a result from one links to. */
export const projectPath = (projectId: string) => `/activities/projects/${projectId}`;

/** A form's responses in Forms, which a result worked out from them links to. */
export const formResponsesPath = (formId: string) => `/forms/${formId}/responses`;

/** A service's numbers in Case Management, which a result counted from its cases links to. */
export const caseFiguresPath = (serviceId: string) => `/cases/figures?serviceId=${serviceId}`;

export const frameworkPath = (frameworkId: string) => `/impact/${frameworkId}`;
export const editFrameworkPath = (frameworkId: string) => `/impact/${frameworkId}/edit`;
export const rollupPath = (frameworkId: string) => `/impact/${frameworkId}/roll-up`;

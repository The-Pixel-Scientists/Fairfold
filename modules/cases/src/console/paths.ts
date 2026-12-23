// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of Case Management's pages, inside the organisation's
// address. A name never goes in one: an address is kept in the browser's
// history and in the web server's logs.

export const CASES_PATH = '/cases';
export const ALL_CASES_PATH = '/cases/all';
export const NEW_CASE_PATH = '/cases/new';
export const REFERRALS_PATH = '/cases/referrals';
export const FIGURES_PATH = '/cases/figures';
export const LOOK_UP_PATH = '/cases/look-up';
export const CASE_SETTINGS_PATH = '/cases/settings';
export const SERVICES_PATH = '/cases/settings/services';
export const ASSESSMENTS_PATH = '/cases/settings/assessments';

export const assessmentFormPath = (formId: string) => `${ASSESSMENTS_PATH}/${formId}`;
export const casePath = (caseId: string) => `${CASES_PATH}/${caseId}`;
export const caseAssessmentPath = (caseId: string, assessmentId: string) =>
  `${casePath(caseId)}/assessments/${assessmentId}`;
export const caseCopyPath = (caseId: string) => `${casePath(caseId)}/copy`;
export const takeInPath = (responseId: string) => `${NEW_CASE_PATH}?response=${responseId}`;

/** Pages outside the tool that it links to. */
export const EMERGENCY_PATH = '/emergency-access';
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;

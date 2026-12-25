// SPDX-License-Identifier: AGPL-3.0-or-later

export const VOLUNTEERS_PATH = '/volunteers';
export const PEOPLE_PATH = '/volunteers/people';
export const NEW_VOLUNTEER_PATH = '/volunteers/people/new';
export const IMPORT_VOLUNTEERS_PATH = '/volunteers/people/import';
export const APPLICATIONS_PATH = '/volunteers/applications';
export const CHECKS_PATH = '/volunteers/checks';
export const VOLUNTEER_ROLES_PATH = '/volunteers/roles';
export const NEW_ROLE_PATH = '/volunteers/roles/new';
export const SHIFTS_PATH = '/volunteers/shifts';
export const NEW_SHIFT_PATH = '/volunteers/shifts/new';
export const HOURS_PATH = '/volunteers/hours';
export const CLAIMS_PATH = '/volunteers/expenses';
export const NEW_CLAIM_PATH = '/volunteers/expenses/new';
export const FIGURES_PATH = '/volunteers/figures';
export const VOLUNTEER_SETTINGS_PATH = '/volunteers/settings';

export const volunteerPath = (id: string) => `${PEOPLE_PATH}/${id}`;
export const rolePath = (id: string) => `${VOLUNTEER_ROLES_PATH}/${id}`;
export const editRolePath = (id: string) => `${rolePath(id)}/edit`;
export const shiftPath = (id: string) => `${SHIFTS_PATH}/${id}`;
export const claimPath = (id: string) => `${CLAIMS_PATH}/${id}`;

/** Other tools' pages, which the console serves beside these. */
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;
export const formPath = (formId: string) => `/forms/${formId}`;
export const responsePath = (formId: string, responseId: string) =>
  `/forms/${formId}/responses/${responseId}`;

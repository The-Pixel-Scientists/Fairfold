// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who answers the form, in the builder's words. An application form is
// answered by applicants and a progress report by grantees; a stand-alone
// form (a survey, sign-up or enquiry) by whoever it is open to, so the
// builder says "people" there and never "applicants".

import { createContext, useContext } from 'react';

/**
 * What the form is for: an application, a progress report, a stand-alone
 * form, or an assessment a member of staff fills in about someone.
 */
export type FormPurpose = 'application' | 'report' | 'form' | 'assessment';

const words = {
  application: { one: 'applicant', many: 'Applicants' },
  report: { one: 'grantee', many: 'Grantees' },
  form: { one: 'person answering', many: 'People' },
  assessment: { one: 'person assessing', many: 'Staff' },
} as const satisfies Record<FormPurpose, { one: string; many: string }>;

export const PurposeContext = createContext<FormPurpose>('application');

/** Who answers the form being built: one of them, and all of them at the start of a sentence. */
export function respondentsFor(purpose: FormPurpose): { one: string; many: string } {
  return words[purpose];
}

/** Who answers the form being built, from the editor around this setting. */
export function useRespondents(): { one: string; many: string } {
  return respondentsFor(useContext(PurposeContext));
}

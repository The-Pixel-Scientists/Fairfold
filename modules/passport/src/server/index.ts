// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The passport module's server entry point (ADR 0016). The handlers, the
// reminder jobs and the contributions are for the API's composition alone
// (apps/api/src/modules/passport.ts). `passportSubjectRules` is for the
// platform's audit writer.

import type { PassportDependencies } from './context.ts';
import { documentHandlers } from './documents.ts';
import { profileHandlers } from './profile.ts';

export type { NewPerson, PassportContext, PassportDependencies, PersonLabel } from './context.ts';
export { passportSubjectRules } from './audit.ts';
export { versionFile } from './documents.ts';
export { uploadedProfileFile } from './files.ts';
export { scanDocumentReminders, sendDocumentReminder } from './reminders.ts';
export { passportRepoint } from './repoint.ts';
export { passportSubjectData } from './subject-data.ts';

export function passportHandlers(deps: PassportDependencies) {
  return {
    ...profileHandlers(deps, () => Promise.resolve([])),
    ...documentHandlers(deps),
  };
}

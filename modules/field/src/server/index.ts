// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's server entry point (ADR 0016, ADR 0080). `fieldHandlers`
// is for apps/api/src/modules/field.ts alone, which registers the routes.
// A tool that puts its records on a phone implements `FieldSource` and
// returns it from its own composition. The rest serve the platform:
// `fieldSubjectRules` the audit writer, `fieldSubjectData` subject access,
// `fieldErasure` erasure, `fieldRepoint` party merges and `fieldWarehouse`
// the warehouse.

import type { FieldContext, FieldDependencies } from './context.ts';
import { overviewHandlers } from './overview.ts';
import { packetHandlers } from './packets.ts';
import { phoneHandlers } from './phones.ts';
import { settingsHandlers } from './settings.ts';
import { submissionHandlers } from './submissions.ts';

export { fieldSubjectRules } from './audit.ts';
export type { FieldContext, FieldDependencies } from './context.ts';
export { fieldErasure } from './erasure.ts';
export { fieldRepoint } from './repoint.ts';
export type { FieldChange, FieldRecord, FieldSource, OfferedRecord } from './source.ts';
export { fieldSubjectData } from './subject-data.ts';
export { fieldWarehouse } from './warehouse.ts';

export function fieldHandlers<Context extends FieldContext>(deps: FieldDependencies<Context>) {
  return {
    ...overviewHandlers(deps),
    ...packetHandlers(deps),
    ...submissionHandlers(deps),
    ...phoneHandlers(deps),
    ...settingsHandlers(deps),
  };
}

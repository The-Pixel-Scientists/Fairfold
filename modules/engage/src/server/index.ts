// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage module's server entry point (ADR 0016). `engageHandlers`,
// `mailingSender` and the contributions are for the API's composition
// alone (apps/api/src/modules/engage.ts), which registers the routes and
// the worker's job. `engageSubjectRules` is for the platform's audit
// writer.

import type { EngageDependencies } from './context.ts';
import { eventHandlers } from './events.ts';
import { mailingHandlers } from './mailings.ts';
import { overviewHandlers } from './overview.ts';
import { publicPageHandlers } from './public-page.ts';
import { sendingHandlers } from './sending.ts';
import { storyHandlers } from './stories.ts';
import { templateHandlers } from './templates.ts';

export type {
  Audiences,
  AwardFilter,
  EngageContext,
  EngageDependencies,
  FormInvitations,
  PersonLabel,
  ReleasedAwards,
} from './context.ts';
export { engageSubjectRules } from './audit.ts';
export { engageErasure } from './erasure.ts';
export { SEND_BATCH, mailingSender, type SendChecked, type SendOutcome } from './job.ts';
export { engageRepoint } from './repoint.ts';
export { readTemplate } from './templates.ts';
export { sharedEvents, type SharedEvent, type SharedEventInput } from './shared-events.ts';
export { engageSubjectData } from './subject-data.ts';
export { engageWarehouse } from './warehouse.ts';

export function engageHandlers(deps: EngageDependencies) {
  return {
    ...mailingHandlers(deps),
    ...sendingHandlers(deps),
    ...templateHandlers(deps),
    ...storyHandlers(deps),
    ...eventHandlers(deps),
    ...overviewHandlers(deps),
    ...publicPageHandlers(deps),
  };
}

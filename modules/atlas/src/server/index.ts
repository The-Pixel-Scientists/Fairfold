// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The atlas module's server entry point (ADR 0016). The handlers, the daily
// load and the contribution are for the API's composition and worker alone
// (apps/api/src/modules/atlas.ts and worker/jobs/open-grants.ts).
// `atlasSubjectRules` is for the platform's audit writer, and
// `suggestFunders` for Bid Manager.

import type { AtlasDependencies } from './context.ts';
import { factsHandlers } from './facts.ts';
import { gapHandlers } from './gaps.ts';
import { grantHandlers } from './grants.ts';
import { overviewHandlers } from './overview.ts';
import { recipientHandlers } from './recipients.ts';
import { workspaceHandlers } from './workspace.ts';

export type { AtlasContext, AtlasDependencies, OrganisationRecord, OwnGrant } from './context.ts';
export { atlasSubjectRules } from './audit.ts';
export { openFunderKnown, suggestFunders } from './grants.ts';
export {
  keepOpenGrants,
  openGrantsRefresh,
  type RefreshDependencies,
  type RefreshOutcome,
} from './refresh.ts';
export { recipientAnswerChange } from './recipients.ts';
export { atlasRepoint } from './repoint.ts';
export { readSources, SOURCES, type GrantsSource } from './sources.ts';
export { atlasWarehouse } from './warehouse.ts';
export { placeChange } from './workspace.ts';

export function atlasHandlers(deps: AtlasDependencies) {
  const workspace = workspaceHandlers(deps);
  const overview = overviewHandlers(deps);
  return {
    ...factsHandlers(deps),
    ...grantHandlers(deps),
    ...gapHandlers(deps),
    ...recipientHandlers(deps),
    ...workspace,
    ...overview,
    /** Writes the usual themes and stages once, and answers with the first page. */
    setUp: async (args: Parameters<typeof overview.getOverview>[0]) => {
      await workspace.startUp(args.tx, args.context);
      return overview.getOverview(args);
    },
  };
}

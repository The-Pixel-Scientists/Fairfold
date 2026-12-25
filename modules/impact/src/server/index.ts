// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The impact module's server entry point (ADR 0016). `impactHandlers` is
// for apps/api/src/modules.ts alone, which registers the routes.
// `impactSubjectRules` is for the platform's audit writer alone, and
// `impactWarehouse` feeds the warehouse snapshot.

import { caseworkFigureHandlers } from './casework-figures.ts';
import type { ImpactDependencies } from './context.ts';
import { evidenceHandlers } from './evidence.ts';
import { formFigureHandlers } from './form-figures.ts';
import { frameworkHandlers } from './frameworks.ts';
import { noteHandlers } from './notes.ts';
import { programmeHandlers } from './programmes.ts';
import { projectOutcomeHandlers } from './project-outcomes.ts';
import { reportedHandlers } from './reported.ts';
import { resultExportHandlers } from './results-export.ts';
import { resultHandlers } from './results.ts';
import { rollupHandlers } from './rollup.ts';
import { summaryHandlers } from './summary.ts';
import { targetHandlers } from './targets.ts';

export type { CaseworkCounts, FormAnswers, ImpactContext, ImpactDependencies } from './context.ts';
export { impactSubjectRules } from './audit.ts';
export { openIndicators, reportFigureHandlers, type ReportFigures } from './report-figures.ts';
export { frameworksInUse } from './read.ts';
export { impactWarehouse } from './warehouse.ts';

export function impactHandlers(deps: ImpactDependencies) {
  const results = resultHandlers(deps);
  return {
    ...frameworkHandlers(deps),
    ...targetHandlers(deps),
    ...results,
    ...formFigureHandlers(deps, results.getResult),
    ...caseworkFigureHandlers(deps, results.getResult),
    ...resultExportHandlers(deps),
    ...evidenceHandlers(deps),
    ...reportedHandlers(deps),
    ...projectOutcomeHandlers(deps),
    ...noteHandlers(deps),
    ...summaryHandlers(deps),
    ...rollupHandlers(deps),
    ...programmeHandlers(deps),
  };
}

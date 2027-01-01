// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The finder module's server entry point (ADR 0016). The handlers and the
// contributions are for the API's composition alone
// (apps/api/src/modules/finder.ts). `finderSubjectRules` is for the
// platform's audit writer, and `finderApprovalKinds` for its approvals.

import { answerHandlers } from './answers.ts';
import { bidHandlers } from './bids.ts';
import type { FinderDependencies } from './context.ts';
import { figureHandlers } from './figures.ts';
import { funderHandlers } from './funders.ts';
import { fundHandlers } from './funds.ts';
import { overviewHandlers } from './overview.ts';
import { setupHandlers } from './setup.ts';

export type { FinderContext, FinderDependencies, FoundFunder } from './context.ts';
export { finderSubjectRules } from './audit.ts';
export { bidFile } from './bids.ts';
export { bidCalendar } from './calendar.ts';
export { finderErasure } from './erasure.ts';
export { uploadedBidFile } from './files.ts';
export { scanBidReminders, sendBidReminder } from './reminders.ts';
export { budgetChange, listChange, questionOrderChange } from './last-changes.ts';
export { finderRepoint } from './repoint.ts';
export { usualChoices, usualFitQuestions, usualStages } from './defaults.ts';
export { finderApprovalKinds } from './sign-off.ts';
export { finderSearch } from './search.ts';
export { finderSubjectData } from './subject-data.ts';
export { bidTasks } from './tasks.ts';
export { finderWarehouse } from './warehouse.ts';

export function finderHandlers(deps: FinderDependencies) {
  const { startUp, ...setup } = setupHandlers(deps);
  const overview = overviewHandlers(deps);
  return {
    ...setup,
    ...funderHandlers(deps),
    ...fundHandlers(deps),
    ...answerHandlers(deps),
    ...bidHandlers(deps),
    ...figureHandlers(deps),
    ...overview,
    /** Writes the usual stages, questions and lists once, and answers with the first page. */
    setUp: async (args: Parameters<typeof overview.getOverview>[0]) => {
      await startUp(args.tx, args.context);
      return overview.getOverview(args);
    },
  };
}

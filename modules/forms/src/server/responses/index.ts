// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The response routes' handlers, for staff and for signed-in respondents.

import type { ResponseDependencies } from './context.ts';
import { portalResolvers, portalResponseHandlers } from './portal.ts';
import { staffResponseHandlers } from './staff.ts';
import { summaryResponseHandlers } from './summary.ts';

export type {
  After,
  DetailRow,
  DraftRow,
  Filters,
  FormFacts,
  ListView,
  NoteRow,
  OpenForm,
  OwnDetail,
  OwnSummary,
  Receipt,
  ResponseContext,
  ResponseDependencies,
  ResponseStore,
  SignedInVersion,
  Span,
  Submitted,
  SummaryRow,
  Totals,
} from './context.ts';

export function responseHandlers<Tx>(deps: ResponseDependencies<Tx>) {
  return {
    ...staffResponseHandlers(deps),
    ...summaryResponseHandlers(deps),
    ...portalResponseHandlers(deps),
  };
}

export { portalResolvers as formsResolvers };

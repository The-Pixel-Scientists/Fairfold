// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's route handlers (ADR 0016). Each route group adds its
// handlers here. They are matched with their contracts, and their scope
// rules registered, in apps/api/src/modules.ts.

import { applicationHandlers } from './applications/handlers.ts';
import { grantsResolvers as applicationResolvers } from './applications/resolvers.ts';
import { attachmentHandlers } from './attachments/handlers.ts';
import { assessmentHandlers } from './assessment/handlers.ts';
import type { AssessmentDependencies } from './assessment/context.ts';
import { assessmentResolvers } from './assessment/resolvers.ts';
import { decisionHandlers } from './decisions/handlers.ts';
import type { DecisionDependencies } from './decisions/context.ts';
import { exportHandlers } from './export/handlers.ts';
import type { ExportDependencies } from './export/publisher.ts';
import type { FormDependencies } from './forms/context.ts';
import { formHandlers } from './forms/handlers.ts';
import type { GrantsDependencies } from './programme/context.ts';
import { messageHandlers } from './messages/handlers.ts';
import type { ConversationDependencies } from './messages/context.ts';
import { monitoringHandlers } from './monitoring/handlers.ts';
import { applicantBudgetHandlers, applicantCountriesHandlers } from './finance/applicant.ts';
import { awardHandlers } from './award/handlers.ts';
import { signingSettingHandlers } from './award/signatures.ts';
import { termsHandlers } from './terms/handlers.ts';
import { fellowshipHandlers } from './fellowships/handlers.ts';
import { financeHandlers } from './finance/handlers.ts';
import { flowHandlers } from './flow/handlers.ts';
import { submissionFieldHandlers } from './award/fields.ts';
import { lifecycleHandlers } from './award/lifecycle.ts';
import { commitmentHandlers } from './finance/commitments.ts';
import { dashboardHandlers } from './finance/dashboards.ts';
import { registerHandlers } from './finance/register.ts';
import { getApplicationsUnderWay } from './finance/under-way.ts';
import { noteHandlers } from './notes/handlers.ts';
import { reportHandlers } from './reports/handlers.ts';
import { riskHandlers } from './risks/handlers.ts';
import { auditHandlers } from './audits/handlers.ts';
import { colleagueHandlers } from './colleagues/handlers.ts';
import { variationRequestHandlers } from './variation-requests/handlers.ts';
import { partnerHandlers } from './partners/handlers.ts';
import { documentHandlers } from './documents/handlers.ts';
import { historyHandlers } from './history/handlers.ts';
import { programmeAreaHandlers } from './programme/area.ts';
import { programmeTermsHandlers } from './programme/terms.ts';
import { programmeCaseHandlers, type CaseDependencies } from './programme/case.ts';
import { entryHandlers } from './programme/entry.ts';
import { revisionHandlers } from './applications/revision.ts';
import { programmeFileHandlers } from './programme/file.ts';
import { programmeSetUpHandlers } from './programme/handlers.ts';
import { referenceHandlers, type ReferenceDependencies } from './references/handlers.ts';
import { reminderHandlers, type ReminderDependencies } from './reminders/handlers.ts';
import { submissionHandlers } from './submissions/handlers.ts';
import { taskHandlers } from './tasks/handlers.ts';
import { templateHandlers, type TemplateDependencies } from './templates/test-send.ts';
import { triageHandlers } from './triage/handlers.ts';
import type { ViewDependencies } from './views/context.ts';
import { viewHandlers } from './views/handlers.ts';
import { ratingHandlers } from './ratings/handlers.ts';
import { voteHandlers, type VoteDependencies } from './votes/handlers.ts';

export type { AssessmentDependencies } from './assessment/context.ts';
export type { DecisionDependencies, MailSender } from './decisions/context.ts';
export type { ExportDependencies } from './export/publisher.ts';
export type { MessageDependencies } from './messages/context.ts';
export type { NoteDependencies, NotesPlatform } from './notes/context.ts';
export type { GrantsTasks } from './tasks/context.ts';
export { applicationTasksAbout } from './tasks/handlers.ts';
export type { ReferenceDependencies, RefereeEmail } from './references/handlers.ts';
export type { ReminderDependencies } from './reminders/handlers.ts';
export type { TemplateDependencies } from './templates/test-send.ts';
export type { ViewDependencies } from './views/context.ts';
export type { VoteDependencies } from './votes/handlers.ts';
export type { FormDependencies } from './forms/context.ts';
export type { BoardDecisions, CaseDependencies } from './programme/case.ts';
export type {
  ConfigHistoryRow,
  GrantsContext,
  GrantsDependencies,
  GrantsPayments,
  ReportFigures,
} from './programme/context.ts';

/** The scope rules the module resolves. */
export const grantsResolvers = { ...applicationResolvers, ...assessmentResolvers };

export function grantsHandlers(
  deps: GrantsDependencies &
    FormDependencies &
    AssessmentDependencies &
    DecisionDependencies &
    ExportDependencies &
    ConversationDependencies &
    ViewDependencies &
    TemplateDependencies &
    ReferenceDependencies &
    ReminderDependencies &
    VoteDependencies &
    CaseDependencies,
) {
  const finance = financeHandlers(deps);
  const { registerRows, unscheduledAwards, ...register } = registerHandlers(deps);
  const { askForVariation: askForAwardChange, ...award } = awardHandlers({
    ...deps,
    schedule: finance.schedule,
  });
  const handlers = {
    ...programmeSetUpHandlers(deps),
    ...formHandlers(deps),
    ...applicationHandlers(deps),
    ...attachmentHandlers(deps),
    ...submissionHandlers(deps),
    ...flowHandlers(deps),
    ...monitoringHandlers(deps),
    ...noteHandlers(deps),
    ...taskHandlers(deps),
    ...finance,
    ...register,
    ...ratingHandlers({ ...deps, registerRows }),
    getApplicationsUnderWay,
    ...dashboardHandlers(deps),
    ...commitmentHandlers({ ...deps, unscheduledAwards }),
    ...lifecycleHandlers(deps),
    ...submissionFieldHandlers(deps),
    ...award,
    ...signingSettingHandlers(),
    ...termsHandlers({ ...deps, schedule: finance.schedule }),
    ...applicantBudgetHandlers(deps),
    ...applicantCountriesHandlers(deps),
    ...messageHandlers(deps),
    ...reportHandlers(deps),
    ...revisionHandlers(deps),
    ...triageHandlers(deps),
    ...viewHandlers(deps),
    ...templateHandlers(deps),
    ...assessmentHandlers(deps),
    ...decisionHandlers(deps),
    ...exportHandlers(deps),
    ...referenceHandlers(deps),
    ...reminderHandlers(deps),
    ...riskHandlers(deps),
    ...voteHandlers(deps),
    ...auditHandlers(deps),
    ...partnerHandlers(deps),
    ...programmeAreaHandlers(deps),
    ...programmeTermsHandlers(deps),
    ...programmeCaseHandlers(deps),
    ...entryHandlers(deps),
    ...documentHandlers(deps),
    ...historyHandlers(deps),
    ...colleagueHandlers(deps),
    ...variationRequestHandlers({
      ...deps,
      schedule: finance.schedule,
      askForVariation: askForAwardChange,
    }),
    ...fellowshipHandlers({ ...deps, schedule: finance.schedule }),
  };
  return { ...handlers, ...programmeFileHandlers(deps, handlers) };
}

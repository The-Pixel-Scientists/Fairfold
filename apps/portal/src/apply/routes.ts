// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The applicant's route through a grant: the programmes open, a round, who is
// applying, then the application, its eligibility, its sections, the check, the
// confirmation and, once it is released, the outcome. Each page loads on demand,
// since the forms are large and an applicant is on the sign-in pages first.

import { idSchema } from '@pixel-scientists/domain';
import { sectionIdSchema } from '@pixel-scientists/domain/forms';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  APPLICATIONS_PATH,
  APPLICATION_PATH,
  BUDGET_PATH,
  COUNTRIES_PATH,
  CHECK_PATH,
  COPY_ANSWERS_PATH,
  ELIGIBILITY_PATH,
  MESSAGES_PATH,
  NEW_CONVERSATION_PATH,
  CONVERSATION_PATH,
  REPORTS_PATH,
  REPORT_PATH,
  AGREEMENT_PATH,
  SPEND_PATH,
  FIGURES_PATH,
  GRANT_PATH,
  PEOPLE_PATH,
  CHANGES_PATH,
  MONITORING_PATH,
  OUTCOME_PATH,
  PROGRAMMES_PATH,
  PROGRAMME_PATH,
  QUESTIONS_PATH,
  REFEREES_PATH,
  SECTION_PATH,
  SENT_PATH,
  START_APPLICATION_PATH,
  SUBMITTED_PATH,
} from '../paths.ts';

interface Checks {
  safeParse: (value: unknown) => { success: boolean };
}

/** Only a real id is an address, so a typing mistake or a made-up link never reaches a page. */
function validParams(checks: Record<string, Checks>): SearchSchema<Params> {
  return {
    safeParse: (input) =>
      Object.entries(checks).every(
        ([name, check]) => check.safeParse((input as Params)[name]).success,
      )
        ? { success: true, data: input as Params }
        : { success: false, error: null },
  };
}

const round = validParams({ roundId: idSchema });
const application = validParams({ applicationId: idSchema });
const section = validParams({ applicationId: idSchema, sectionId: sectionIdSchema });
const conversation = validParams({ applicationId: idSchema, conversationId: idSchema });
const applicationReport = validParams({ applicationId: idSchema, reportId: idSchema });

export const applyRoutes: readonly RouteDefinition[] = [
  {
    path: PROGRAMMES_PATH,
    title: 'Programmes you can apply to',
    load: () => import('./ProgrammesPage.tsx'),
  },
  {
    path: PROGRAMME_PATH,
    title: 'Programme',
    params: round,
    load: () => import('./RoundPage.tsx'),
  },
  {
    path: QUESTIONS_PATH,
    title: 'Questions you will answer',
    params: round,
    load: () => import('./QuestionsPage.tsx'),
  },
  {
    path: START_APPLICATION_PATH,
    title: 'Who is applying?',
    params: round,
    load: () => import('./StartApplicationPage.tsx'),
  },
  {
    path: APPLICATIONS_PATH,
    title: 'Your applications',
    load: () => import('./ApplicationsPage.tsx'),
  },
  {
    path: APPLICATION_PATH,
    title: 'Your application',
    params: application,
    load: () => import('./ApplicationPage.tsx'),
  },
  {
    path: ELIGIBILITY_PATH,
    title: 'Check you can apply',
    params: application,
    load: () => import('./EligibilityPage.tsx'),
  },
  {
    path: SECTION_PATH,
    title: 'Your application',
    // Every section is at this route: say which one, as the browser tab does.
    announceName: true,
    params: section,
    load: () => import('./SectionPage.tsx'),
  },
  {
    path: BUDGET_PATH,
    title: 'Project budget',
    params: application,
    load: () => import('./BudgetPage.tsx'),
  },
  {
    path: COUNTRIES_PATH,
    title: 'Countries',
    params: application,
    load: () => import('./CountriesPage.tsx'),
  },
  {
    path: REFEREES_PATH,
    title: 'Your referees',
    params: application,
    load: () => import('./RefereesPage.tsx'),
  },
  {
    path: COPY_ANSWERS_PATH,
    title: 'Copy answers',
    params: application,
    load: () => import('./CopyAnswersPage.tsx'),
  },
  {
    path: CHECK_PATH,
    title: 'Check your answers',
    params: application,
    load: () => import('./CheckPage.tsx'),
  },
  {
    path: SUBMITTED_PATH,
    title: 'Application submitted',
    params: application,
    load: () => import('./SubmittedPage.tsx'),
  },
  {
    path: OUTCOME_PATH,
    title: 'Your outcome',
    params: application,
    load: () => import('./OutcomePage.tsx'),
  },
  {
    path: SENT_PATH,
    title: 'What was sent',
    params: application,
    load: () => import('./SentPage.tsx'),
  },
  {
    path: MONITORING_PATH,
    title: 'Equality monitoring',
    params: application,
    load: () => import('./MonitoringPage.tsx'),
  },
  {
    path: MESSAGES_PATH,
    title: 'Messages',
    params: application,
    load: () => import('./MessagesPage.tsx'),
  },
  {
    path: NEW_CONVERSATION_PATH,
    title: 'Write to the funder',
    params: application,
    load: () => import('./NewConversationPage.tsx'),
  },
  {
    path: CONVERSATION_PATH,
    title: 'Conversation',
    params: conversation,
    load: () => import('./ConversationPage.tsx'),
  },
  {
    path: REPORTS_PATH,
    title: 'Progress reports',
    params: application,
    load: () => import('./ReportsPage.tsx'),
  },
  {
    path: REPORT_PATH,
    title: 'Progress report',
    params: applicationReport,
    load: () => import('./ReportPage.tsx'),
  },
  {
    path: AGREEMENT_PATH,
    title: 'Grant agreement',
    params: application,
    load: () => import('./AgreementPage.tsx'),
  },
  {
    path: SPEND_PATH,
    title: 'Your spending',
    params: application,
    load: () => import('./SpendPage.tsx'),
  },
  {
    path: GRANT_PATH,
    title: 'Your grant',
    params: application,
    load: () => import('./GrantPage.tsx'),
  },
  {
    path: FIGURES_PATH,
    title: 'Your figures',
    params: application,
    load: () => import('./FiguresPage.tsx'),
  },
  {
    path: PEOPLE_PATH,
    title: 'Who is working on this',
    params: application,
    load: () => import('./PeoplePage.tsx'),
  },
  {
    path: CHANGES_PATH,
    title: 'Changes to your grant',
    params: application,
    load: () => import('./ChangesPage.tsx'),
  },
];

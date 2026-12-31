// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's staff screens: the routes the console adds under a
// funder's address, and the pages they put in its navigation. Programme
// set-up, the form builder, submissions, assessment and decisions are here,
// and the 360Giving file for the console's Data page; later grants screens
// extend both lists.

import { idSchema } from '@pixel-scientists/domain';
import type { NavigationPage, Permission } from '@pixel-scientists/domain/platform';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';
import { lazy } from 'react';

import { REVIEW_WORKLOAD_PATH, REVIEWS_PATH } from './assessment/paths.ts';
import { FELLOWSHIPS_PATH } from './fellowships/words.ts';
import { DECISION_REASONS_PATH } from './decisions/paths.ts';
import { REFERENCE_QUESTIONS_PATH } from './references/paths.ts';
import {
  COMMITMENTS_PATH,
  GRANT_PROGRESS_PATH,
  GRANTS_PATH,
  UNDER_WAY_PATH,
} from './finance/paths.ts';
import { PROGRESS_REPORTS_PATH } from './reports/paths.ts';
import { AUDITS_PATH } from './audits/words.ts';
import { DOCUMENTS_PATH } from './documents/words.ts';
import { HISTORY_PATH } from './history/words.ts';
import { RATING_RULES_PATH, SCORECARD_PATH } from './ratings/paths.ts';
import { RISKS_PATH } from './risks/words.ts';
import { NEW_PROGRAMME_PATH, PROGRAMMES_PATH } from './programme/paths.ts';
import { SUBMISSIONS_PATH } from './submissions/paths.ts';
import { NEW_VOTE_PATH, VOTES_PATH } from './votes/words.ts';
import { LABELS_PATH } from './submissions/views/paths.ts';
import { AGREEMENT_SIGNING_PATH } from './agreements/paths.ts';
import { CHANGE_KINDS_PATH } from './variation-requests/paths.ts';

/** Only real ids are the addresses of programmes, rounds and stages, so `/programmes/new` and typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

/** Pages for someone who can set up programmes or read submissions. Each page says so itself when the person cannot. */
export const grantsRoutes: readonly RouteDefinition[] = [
  {
    path: PROGRAMMES_PATH,
    title: 'Programmes',
    load: () => import('./programme/ProgrammesPage.tsx'),
  },
  {
    path: NEW_PROGRAMME_PATH,
    title: 'New programme',
    load: () => import('./programme/NewProgrammePage.tsx'),
  },
  {
    path: '/programmes/:programmeId',
    title: 'Programme',
    named: true,
    params: ids,
    load: () => import('./programme/ProgrammePage.tsx'),
  },
  {
    path: '/programmes/:programmeId/edit',
    title: 'Edit programme',
    named: true,
    params: ids,
    load: () => import('./programme/EditProgrammePage.tsx'),
  },
  {
    path: '/programmes/:programmeId/area',
    title: 'Where it funds',
    named: true,
    params: ids,
    load: () => import('./programme/AreaPage.tsx'),
  },
  {
    path: '/programmes/:programmeId/terms',
    title: 'Standard agreement terms',
    named: true,
    params: ids,
    load: () => import('./programme/TermsPage.tsx'),
  },
  {
    path: '/programmes/:programmeId/case',
    title: 'Business case',
    named: true,
    params: ids,
    load: () => import('./programme/CasePage.tsx'),
  },
  {
    path: '/programmes/:programmeId/emails',
    title: 'Outcome emails',
    named: true,
    params: ids,
    load: () => import('./programme/EmailsPage.tsx'),
  },
  {
    path: '/programmes/:programmeId/rounds/new',
    title: 'New round',
    named: true,
    params: ids,
    load: () => import('./programme/NewRoundPage.tsx'),
  },
  {
    path: '/rounds/:roundId',
    title: 'Round',
    named: true,
    params: ids,
    load: () => import('./programme/RoundPage.tsx'),
  },
  {
    path: '/rounds/:roundId/dashboard',
    title: 'Round dashboard',
    named: true,
    params: ids,
    load: () => import('./finance/RoundDashboardPage.tsx'),
  },
  {
    path: '/programmes/:programmeId/dashboard',
    title: 'Programme dashboard',
    named: true,
    params: ids,
    load: () => import('./finance/ProgrammeDashboardPage.tsx'),
  },
  {
    path: '/programmes/:programmeId/scorecard',
    title: 'Programme scorecard',
    named: true,
    params: ids,
    load: () => import('./ratings/ProgrammeScorecardPage.tsx'),
  },
  {
    path: SCORECARD_PATH,
    title: 'Scorecard',
    load: () => import('./ratings/ScorecardPage.tsx'),
  },
  {
    path: RATING_RULES_PATH,
    title: 'Rating thresholds',
    load: () => import('./ratings/RulesPage.tsx'),
  },
  {
    path: '/rounds/:roundId/edit',
    title: 'Edit round',
    named: true,
    params: ids,
    load: () => import('./programme/EditRoundPage.tsx'),
  },
  {
    path: '/rounds/:roundId/stages',
    title: 'Stages',
    named: true,
    params: ids,
    load: () => import('./programme/StagesPage.tsx'),
  },
  {
    path: '/rounds/:roundId/flow',
    title: 'Flow',
    named: true,
    params: ids,
    load: () => import('./flow/FlowPage.tsx'),
  },
  {
    path: '/rounds/:roundId/reminders',
    title: 'Reminders',
    named: true,
    params: ids,
    load: () => import('./programme/RemindersPage.tsx'),
  },
  {
    path: '/rounds/:roundId/stages/:stageId/rubric',
    title: 'Rubric',
    params: ids,
    load: () => import('./programme/RubricPage.tsx'),
  },
  {
    path: '/rounds/:roundId/report-form',
    title: 'Progress report form',
    named: true,
    params: ids,
    load: () => import('./forms/ReportFormPage.tsx'),
  },
  {
    path: '/rounds/:roundId/form',
    title: 'Application form',
    named: true,
    params: ids,
    load: () => import('./forms/FormPage.tsx'),
  },
  {
    path: '/rounds/:roundId/form/:formVersionId',
    title: 'Form version',
    named: true,
    params: ids,
    load: () => import('./forms/FormEditorPage.tsx'),
  },
  {
    path: SUBMISSIONS_PATH,
    title: 'Submissions',
    load: () => import('./submissions/SubmissionsPage.tsx'),
  },
  {
    path: UNDER_WAY_PATH,
    title: 'Applications under way',
    load: () => import('./finance/UnderWayPage.tsx'),
  },
  {
    path: LABELS_PATH,
    title: 'Labels',
    load: () => import('./submissions/views/LabelsPage.tsx'),
  },
  {
    path: '/assisted-applications/:applicationId',
    title: 'Application for an applicant',
    named: true,
    params: ids,
    load: () => import('./submissions/assisted/AssistedPage.tsx'),
  },
  {
    path: GRANTS_PATH,
    title: 'Grants',
    load: () => import('./finance/GrantsPage.tsx'),
  },
  {
    path: GRANT_PROGRESS_PATH,
    title: 'How grants are doing',
    load: () => import('./finance/GrantProgressPage.tsx'),
  },
  {
    path: '/grants/:submissionId',
    title: 'Grant',
    params: ids,
    load: () => import('./finance/GrantPage.tsx'),
  },
  {
    path: FELLOWSHIPS_PATH,
    title: 'Fellowships',
    load: () => import('./fellowships/FellowshipsPage.tsx'),
  },
  {
    path: `${FELLOWSHIPS_PATH}/:submissionId`,
    title: 'Fellowship',
    params: ids,
    load: () => import('./fellowships/FellowshipPage.tsx'),
  },
  {
    path: VOTES_PATH,
    title: 'Community votes',
    load: () => import('./votes/VotesPage.tsx'),
  },
  {
    path: NEW_VOTE_PATH,
    title: 'New vote',
    load: () => import('./votes/NewVotePage.tsx'),
  },
  {
    path: `${VOTES_PATH}/:voteId`,
    title: 'Community vote',
    params: ids,
    load: () => import('./votes/VotePage.tsx'),
  },
  {
    path: COMMITMENTS_PATH,
    title: 'Commitments',
    load: () => import('./finance/CommitmentsPage.tsx'),
  },
  {
    path: PROGRESS_REPORTS_PATH,
    title: 'Progress reports',
    load: () => import('./reports/ProgressReportsPage.tsx'),
  },
  {
    path: RISKS_PATH,
    title: 'Risks',
    load: () => import('./risks/RiskRegisterPage.tsx'),
  },
  {
    path: AUDITS_PATH,
    title: 'Audit samples',
    load: () => import('./audits/AuditSamplesPage.tsx'),
  },
  {
    path: `${AUDITS_PATH}/:sampleId`,
    title: 'Audit sample',
    named: true,
    params: ids,
    load: () => import('./audits/AuditSamplePage.tsx'),
  },
  {
    path: DOCUMENTS_PATH,
    title: 'Documents',
    load: () => import('./documents/DocumentsPage.tsx'),
  },
  {
    path: `${DOCUMENTS_PATH}/imports/:importId`,
    title: 'Historic files',
    named: true,
    params: ids,
    load: () => import('./documents/HistoricImportPage.tsx'),
  },
  {
    path: HISTORY_PATH,
    title: 'Grants history',
    load: () => import('./history/HistoryPage.tsx'),
  },
  {
    path: `${HISTORY_PATH}/:importId`,
    title: 'Grants history',
    named: true,
    params: ids,
    load: () => import('./history/HistoryImportPage.tsx'),
  },
  {
    path: '/applicant-asks',
    title: 'Asks from applicants',
    load: () => import('./colleagues/ApplicantAsksPage.tsx'),
  },
  {
    path: '/messages-waiting',
    title: 'Messages waiting',
    load: () => import('./submissions/messages/WaitingPage.tsx'),
  },
  {
    path: CHANGE_KINDS_PATH,
    title: 'Kinds of change',
    load: () => import('./variation-requests/ChangeKindsPage.tsx'),
  },
  {
    path: DECISION_REASONS_PATH,
    title: 'Reasons for decisions',
    load: () => import('./decisions/ReasonsPage.tsx'),
  },
  {
    path: REFERENCE_QUESTIONS_PATH,
    title: 'Reference questions',
    load: () => import('./references/QuestionsPage.tsx'),
  },
  {
    path: AGREEMENT_SIGNING_PATH,
    title: 'Signing agreements',
    load: () => import('./agreements/AgreementSigningPage.tsx'),
  },
  {
    path: '/submissions/:submissionId',
    title: 'Submission',
    params: ids,
    load: () => import('./submissions/SubmissionPage.tsx'),
  },
  {
    path: '/submissions/:submissionId/conversations',
    title: 'Conversations',
    params: ids,
    load: () => import('./submissions/messages/ConversationsPage.tsx'),
  },
  {
    path: '/submissions/:submissionId/conversations/new',
    title: 'Start a conversation',
    params: ids,
    load: () => import('./submissions/messages/NewConversationPage.tsx'),
  },
  {
    path: '/submissions/:submissionId/conversations/:conversationId',
    title: 'Conversation',
    params: ids,
    load: () => import('./submissions/messages/ConversationPage.tsx'),
  },
  {
    path: '/rounds/:roundId/reviewers',
    title: 'Reviewers',
    named: true,
    params: ids,
    load: () => import('./assessment/ReviewersPage.tsx'),
  },
  {
    path: '/rounds/:roundId/score-spread',
    title: 'Score spread',
    named: true,
    params: ids,
    load: () => import('./assessment/SpreadPage.tsx'),
  },
  {
    path: '/rounds/:roundId/score-patterns',
    title: 'Score patterns',
    named: true,
    params: ids,
    load: () => import('./assessment/ScorePatternsPage.tsx'),
  },
  {
    path: '/rounds/:roundId/decisions',
    title: 'Decisions',
    named: true,
    params: ids,
    load: () => import('./decisions/DecisionsPage.tsx'),
  },
  {
    path: '/rounds/:roundId/decisions/release',
    title: 'Release decisions',
    named: true,
    params: ids,
    load: () => import('./decisions/ReleasePage.tsx'),
  },
  {
    path: REVIEW_WORKLOAD_PATH,
    title: 'Reviewer workload',
    load: () => import('./assessment/WorkloadPage.tsx'),
  },
  {
    path: REVIEWS_PATH,
    title: 'My reviews',
    load: () => import('./assessment/MyReviewsPage.tsx'),
  },
  {
    path: '/reviews/:assignmentId',
    title: 'Review',
    params: ids,
    load: () => import('./assessment/ReviewPage.tsx'),
  },
];

/** What the console's navigation lists for grants, each shown only to a session that holds its permission. */
export const grantsNavigation = [
  {
    page: 'programmes',
    to: PROGRAMMES_PATH,
    label: 'Programmes',
    permission: 'grants.programmes.manage',
  },
  {
    page: 'submissions',
    to: SUBMISSIONS_PATH,
    label: 'Submissions',
    permission: 'grants.applications.read',
  },
  {
    page: 'grants',
    to: GRANTS_PATH,
    label: 'Grants',
    permission: 'grants.applications.read',
  },
  {
    page: 'grant_progress',
    to: GRANT_PROGRESS_PATH,
    label: 'How grants are doing',
    permission: 'grants.progress.read',
  },
  {
    page: 'scorecard',
    to: SCORECARD_PATH,
    label: 'Scorecard',
    permission: 'grants.progress.read',
  },
  {
    page: 'fellowships',
    to: FELLOWSHIPS_PATH,
    label: 'Fellowships',
    permission: 'grants.applications.read',
  },
  {
    page: 'votes',
    to: VOTES_PATH,
    label: 'Community votes',
    permission: 'grants.applications.read',
  },
  {
    page: 'commitments',
    to: COMMITMENTS_PATH,
    label: 'Commitments',
    permission: 'grants.applications.read',
  },
  {
    page: 'progress_reports',
    to: PROGRESS_REPORTS_PATH,
    label: 'Progress reports',
    permission: 'grants.applications.read',
  },
  { page: 'my_reviews', to: REVIEWS_PATH, label: 'My reviews', permission: 'grants.reviews.score' },
  { page: 'risks', to: RISKS_PATH, label: 'Risks', permission: 'grants.applications.read' },
  { page: 'audits', to: AUDITS_PATH, label: 'Audits', permission: 'grants.applications.read' },
  {
    page: 'documents',
    to: DOCUMENTS_PATH,
    label: 'Documents',
    permission: 'grants.documents.manage',
  },
  {
    page: 'history',
    to: HISTORY_PATH,
    label: 'Grants history',
    permission: 'grants.history.load',
  },
  {
    page: 'review_workload',
    to: REVIEW_WORKLOAD_PATH,
    label: 'Reviewer workload',
    permission: 'grants.reviews.assign',
  },
] as const satisfies readonly {
  page: NavigationPage;
  to: string;
  label: string;
  permission: Permission;
}[];

/** The 360Giving part of the Data page, for a member with `grants.data.export`. Its code loads when the page shows it. */
export const ThreeSixtyGivingSection = lazy(() => import('./export/ThreeSixtyGivingSection.tsx'));

/** An organisation's funding and grants, for its record in CRM. */
export {
  OrganisationApplicationsPanel,
  OrganisationFunding,
  OrganisationGrantsPanel,
  organisationGrantsPath,
  organisationSubmissionsPath,
} from './finance/OrganisationGrants.tsx';
export type { OrganisationGrantsProps } from './finance/OrganisationGrants.tsx';

/** Why Awarded, Paid and Still to pay may not add up, for Home (#1077). */
export { figureNotes } from './finance/grants.ts';

/** What was awarded and paid each year, for Home (#281). */
export { AwardedPaidYears } from './finance/AwardedPaidYears.tsx';
export type { AwardedPaidYearsProps, YearFigures } from './finance/AwardedPaidYears.tsx';

/** A person's applications, for their record in CRM. */
export {
  PersonApplicationsPanel,
  personSubmissionsPath,
} from './submissions/PersonApplications.tsx';
export type { PersonApplicationsProps } from './submissions/PersonApplications.tsx';
/** The live risks on an organisation's applications and grants, for its record in CRM. */
export { OrganisationRisksPanel } from './risks/OrganisationRisks.tsx';
/** Linked documents and historic files, for a programme's, grant's or organisation's page. */
export { LinkedDocumentsPanel } from './documents/LinkedDocumentsPanel.tsx';
/** Where an organisation or person is a partner, for their record in CRM. */
export {
  OrganisationPartnershipsPanel,
  PersonPartnershipsPanel,
} from './partners/OrganisationPartnerships.tsx';

export { GrantExtensions, ReportIndicators, SubmissionExtensions } from './extensions.tsx';
export type {
  GrantExtension,
  GrantPartProps,
  LoadIndicators,
  SubmissionExtension,
  SubmissionPartProps,
} from './extensions.tsx';

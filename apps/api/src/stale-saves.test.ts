// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every save that changes a record is refused when it comes from a copy that
// is out of date (ADR 0089). A route that changes one without that check is
// named here with the reason it is safe, so a new one cannot be forgotten.

import { expect, it } from 'vitest';

import { composeModules } from './modules.ts';

const publicTenants = {
  tenant: () => Promise.resolve(undefined),
  logo: () => Promise.resolve(undefined),
  portalCss: () => Promise.resolve(undefined),
  rounds: () => Promise.resolve([]),
  roundChecks: () => Promise.resolve([]),
  embedOrigins: () => Promise.resolve([]),
};

/** Saves that are not checked this way, and why. */
const UNCHECKED: Readonly<Record<string, string>> = {
  // Activities
  'PUT /console/activity-shared-costs/:sharedCostId': 'TODO',
  'PUT /console/grantee-support/:supportId': 'TODO',
  'PUT /console/projects/:projectId/budget': 'TODO',
  'PUT /console/projects/:projectId/milestones/:milestoneId': 'TODO',
  'PUT /console/supplier-contracts/:supplierContractId/payments/:contractPaymentId': 'TODO',
  // Bid Manager
  'PUT /console/bid-manager/bids/:bidId/budget': 'TODO',
  'PUT /console/bid-manager/bids/:bidId/question-order': 'TODO',
  'PUT /console/bid-manager/bids/:bidId/result': 'TODO',
  'PUT /console/bid-manager/choices/:choiceId': 'TODO',
  'PUT /console/bid-manager/fit-question-order': 'TODO',
  'PUT /console/bid-manager/fit-questions/:fitQuestionId': 'TODO',
  'PUT /console/bid-manager/funders/:funderId/contacts/:contactId': 'TODO',
  'PUT /console/bid-manager/funds/:fundId': 'TODO',
  'PUT /console/bid-manager/stage-order': 'TODO',
  'PUT /console/bid-manager/stages/:stageId': 'TODO',
  // CRM
  'PATCH /console/crm/lists/:listId': 'TODO',
  'PUT /console/crm/emails/:emailId/grants': 'TODO',
  'PUT /console/crm/mail-log': 'TODO',
  // Case Management
  'PUT /console/case-assessment-forms/:formId': 'TODO',
  'PUT /console/case-assessment-forms/:formId/draft': 'TODO',
  'PUT /console/case-services/:serviceId': 'TODO',
  // Communications
  'PUT /console/events/:eventId/attendees/:attendeeId': 'TODO',
  'PUT /console/mailing-service/audience': 'TODO',
  'PUT /console/mailing-service/key': 'TODO',
  'PUT /console/stories/:storyId/pictures/:pictureId': 'TODO',
  // Data Protection
  'PUT /console/rights-request-settings': 'TODO',
  'PUT /console/rights-requests/:requestId/tasks/:taskId': 'TODO',
  // Due Diligence
  'PUT /console/applications/:applicationId/checklists/:checklistId': 'TODO',
  // Field App
  'PUT /console/field-settings': 'TODO',
  // Forms
  'PUT /console/form-responses/:responseId/follow-up': 'TODO',
  'PUT /console/form-responses/:responseId/place': 'TODO',
  'PUT /console/forms/:formId/retention': 'TODO',
  'PUT /console/forms/:formId/settings': 'TODO',
  'PUT /console/forms/:formId/watch': 'TODO',
  'PUT /portal/forms/:formId/draft': 'TODO',
  // Fund Accounting
  'PUT /console/award-funds/:awardId': 'TODO',
  'PUT /console/award-funds/:awardId/payments/:paymentId': 'TODO',
  'PUT /console/fund-charge-rules/:ruleId': 'TODO',
  'PUT /console/fund-periods/:periodId': 'TODO',
  'PUT /console/funds/:fundId/budgets/:periodId': 'TODO',
  // Funding Map
  'PUT /console/funding-map/organisations/:organisationId/matches': 'TODO',
  'PUT /console/funding-map/stages/:stageId': 'TODO',
  'PUT /console/funding-map/themes/:themeId': 'TODO',
  'PUT /console/funding-map/unplaced': 'TODO',
  // Fundraising
  'PUT /console/gift-aid-claims/:claimId/small-donations': 'TODO',
  'PUT /console/gift-aid-declarations/:declarationId': 'TODO',
  // Governance
  'PUT /console/board-meetings/:meetingId/attendance': 'TODO',
  'PUT /console/board-members/:memberId': 'TODO',
  'PUT /portal/board/proposals/:proposalId/answer': 'TODO',
  // Grants
  'PATCH /console/submissions/:submissionId/labels': 'TODO',
  'PUT /console/assisted-applications/:applicationId/answers': 'TODO',
  'PUT /console/audit-samples/:sampleId/grants/:submissionId': 'TODO',
  'PUT /console/document-hosts': 'TODO',
  'PUT /console/exports/360giving/publisher': 'TODO',
  'PUT /console/history-imports/:importId/mapping': 'TODO',
  'PUT /console/labels/:labelId': 'TODO',
  'PUT /console/programmes/:programmeId/email-templates': 'TODO',
  'PUT /console/programmes/:programmeId/fields': 'TODO',
  'PUT /console/review-kinds': 'TODO',
  'PUT /console/reviews/:assignmentId/scores': 'TODO',
  'PUT /console/rounds/:roundId/entry': 'TODO',
  'PUT /console/rounds/:roundId/flow': 'TODO',
  'PUT /console/rounds/:roundId/monitoring-form': 'TODO',
  'PUT /console/rounds/:roundId/reminder-setting': 'TODO',
  'PUT /console/rounds/:roundId/report-form': 'TODO',
  'PUT /console/rounds/:roundId/stages': 'TODO',
  'PUT /console/rounds/:roundId/task-templates': 'TODO',
  'PUT /console/saved-views/:viewId': 'TODO',
  'PUT /console/stages/:stageId/adjusted-scores': 'TODO',
  'PUT /console/submissions/:submissionId/agreement': 'TODO',
  'PUT /console/submissions/:submissionId/conditions': 'TODO',
  'PUT /console/submissions/:submissionId/conversations/:conversationId/emails/:emailId': 'TODO',
  'PUT /console/submissions/:submissionId/countries': 'TODO',
  'PUT /console/submissions/:submissionId/decision/board-decision': 'TODO',
  'PUT /console/submissions/:submissionId/fellowship': 'TODO',
  'PUT /console/submissions/:submissionId/fellowship/people/:fellowshipPersonId': 'TODO',
  'PUT /console/submissions/:submissionId/fields': 'TODO',
  'PUT /console/submissions/:submissionId/finance-reference': 'TODO',
  'PUT /console/submissions/:submissionId/owner': 'TODO',
  'PUT /console/submissions/:submissionId/partners/:partnerId': 'TODO',
  'PUT /console/submissions/:submissionId/progress-reports/:reportId/due-date': 'TODO',
  'PUT /console/submissions/:submissionId/rating': 'TODO',
  'PUT /console/votes/:voteId': 'TODO',
  'PUT /console/votes/:voteId/options': 'TODO',
  'PUT /console/votes/:voteId/options/:voteOptionId': 'TODO',
  'PUT /console/votes/:voteId/outcome': 'TODO',
  'PUT /portal/applications/:applicationId/answers': 'TODO',
  'PUT /portal/applications/:applicationId/budget': 'TODO',
  'PUT /portal/applications/:applicationId/colleagues/:colleagueId': 'TODO',
  'PUT /portal/applications/:applicationId/countries': 'TODO',
  'PUT /portal/applications/:applicationId/monitoring': 'TODO',
  'PUT /portal/applications/:applicationId/progress-reports/:reportId/draft': 'TODO',
  'PUT /portal/applications/:applicationId/spend': 'TODO',
  // Impact
  'PUT /console/indicator-targets/:targetId': 'TODO',
  'PUT /portal/applications/:applicationId/figures/:figureId': 'TODO',
  // Integrations
  'PUT /console/agent-access': 'TODO',
  'PUT /console/agent-clients/:agentClientId/limit': 'TODO',
  'PUT /console/agent-proposal-settings': 'TODO',
  'PUT /console/agent-tools': 'TODO',
  'PUT /console/api-clients/:clientId': 'TODO',
  'PUT /console/webhooks/:webhookId': 'TODO',
  // Membership
  'PUT /console/membership/charges/:chargeId': 'TODO',
  'PUT /console/membership/events/:eventId': 'TODO',
  'PUT /portal/membership/:memberId/directory': 'TODO',
  'PUT /portal/membership/development/activities/:activityId': 'TODO',
  'PUT /portal/membership/development/goals/:goalId': 'TODO',
  'PUT /portal/membership/development/plan': 'TODO',
  // Organisation Profile
  'PUT /console/organisation-profile': 'TODO',
  'PUT /console/organisation-profile/bank-evidence/:accountId': 'TODO',
  'PUT /console/organisation-profile/document-kinds/:kindId': 'TODO',
  'PUT /console/organisation-profile/documents/:documentId': 'TODO',
  'PUT /console/organisation-profile/documents/:documentId/versions/:versionId/expiry': 'TODO',
  'PUT /console/organisation-profile/extra-details/:detailId': 'TODO',
  'PUT /console/organisation-profile/people/:entryId': 'TODO',
  'PUT /console/organisation-profile/years/:yearId': 'TODO',
  'PUT /console/profile-request-templates/:templateId': 'TODO',
  'PUT /console/profile-shares/:shareId': 'TODO',
  'PUT /console/received-profiles/:receivedId/people/:entryId': 'TODO',
  // Organisations and people
  'PATCH /console/relationships/:relationshipId': 'TODO',
  'PUT /console/organisations/:organisationId/fields': 'TODO',
  'PUT /console/organisations/:organisationId/identifiers/:identifierId/verification': 'TODO',
  'PUT /console/people/:personId/fields': 'TODO',
  'PUT /portal/organisations/:organisationId': 'TODO',
  'PUT /portal/profile': 'TODO',
  'PUT /portal/profile/preferences': 'TODO',
  // Payments
  'PUT /console/payments/accounts-link/codes': 'TODO',
  'PUT /console/payments/accounts-link/credentials': 'TODO',
  'PUT /console/payments/accounts-link/layout': 'TODO',
  'PUT /console/payments/accounts-link/mappings': 'TODO',
  'PUT /console/payments/accounts-link/settings': 'TODO',
  'PUT /console/payments/ledger-layout': 'TODO',
  'PUT /console/payments/owed/:owedId': 'TODO',
  'PUT /console/payments/payees/:partyId/reference': 'TODO',
  'PUT /console/payments/requests/:requestId/reference': 'TODO',
  // Platform
  'PATCH /console/settings/modules': 'TODO',
  'PATCH /console/teams/:teamId': 'TODO',
  'PUT /console/import-matchings': 'TODO',
  'PUT /console/import-sources/:sourceId': 'TODO',
  'PUT /console/question-bank/:questionId': 'TODO',
  'PUT /console/retention-policies': 'TODO',
  'PUT /console/settings/approvals': 'TODO',
  'PUT /console/settings/currencies': 'TODO',
  'PUT /console/settings/custom-fields': 'TODO',
  'PUT /console/settings/navigation': 'TODO',
  'PUT /console/settings/portal-css': 'TODO',
  'PUT /console/settings/portal-css/draft': 'TODO',
  'PUT /console/settings/theme': 'TODO',
  'PUT /console/settings/theme/logo': 'TODO',
  'PUT /console/settings/theme/tokens': 'TODO',
  'PUT /console/sso/providers/:providerId': 'TODO',
  'PUT /console/tasks/:taskId': 'TODO',
  'PUT /console/team/members/:membershipId/roles': 'TODO',
  'PUT /console/teams/:teamId/members/:membershipId': 'TODO',
  'PUT /console/warehouse/feeds/:feedId': 'TODO',
  'PUT /console/warehouse/personal-data': 'TODO',
  'PUT /console/warehouse/sources/:sourceId': 'TODO',
  // Recruitment
  'PUT /console/recruitment/candidates/:candidateId/checks/:itemId': 'TODO',
  'PUT /console/recruitment/interviews/:slotId': 'TODO',
  'PUT /console/recruitment/scoring/:candidateId': 'TODO',
  'PUT /console/recruitment/vacancies/:vacancyId/questions': 'TODO',
  'PUT /console/recruitment/vacancies/:vacancyId/selection': 'TODO',
  'PUT /portal/recruitment/applications/:candidateId/equality': 'TODO',
  // Reporting
  'PUT /console/dashboards/:dashboardId': 'TODO',
  'PUT /console/disclosure-rule': 'TODO',
  'PUT /console/reports/:reportId/schedule': 'TODO',
  // Volunteers
  'PUT /console/volunteering/claims/:claimId': 'TODO',
  'PUT /console/volunteering/hours/:hoursId': 'TODO',
  'PUT /console/volunteering/volunteers/:volunteerId/evidence/:evidenceId': 'TODO',
  'PUT /portal/volunteering/claims/:claimId': 'TODO',
  'PUT /portal/volunteering/hours/:hoursId': 'TODO',
};

it('every save is checked against the copy it was made from, or says why not', () => {
  const unchecked = composeModules({ publicTenants })
    .routes.filter(
      ({ contract }) =>
        (contract.method === 'PUT' || contract.method === 'PATCH') &&
        contract.refusesStale !== true,
    )
    .map(({ contract }) => `${contract.method} ${contract.path}`);
  expect(unchecked.toSorted()).toEqual(Object.keys(UNCHECKED).toSorted());
});

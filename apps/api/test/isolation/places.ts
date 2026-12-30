// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the record each path names is kept, so the tenant walk can fill a
// path with a real record of the first funder's. A path that starts with one
// here uses it, and the longest match wins. A route with a new kind of id in
// its path needs a line here, and the walk says so.

export interface Place {
  /** The record's own table, or a query's FROM where one table is not enough. */
  readonly from: string;
  /** The column that holds each id in the path. */
  readonly ids: Readonly<Record<string, string>>;
  readonly where?: string;
  /** The membership that may reach the record, where the route's permission is not enough. */
  readonly membership?: string;
  /** The person whose record it is in the portal. */
  readonly person?: string;
  /** Takes the row written last, where a request names two and the first is taken. */
  readonly last?: true;
}

const of = (from: string, ids: Record<string, string>, where?: string): Place => ({
  from,
  ids,
  ...(where === undefined ? {} : { where }),
});

/** A record on a submission, which staff reach through it. */
const onSubmission = (table: string, param: string, column = 'id') =>
  of(table, { [param]: column, submissionId: 'application_id' });

/** An email that came to a conversation on an application, with any file it brought. */
const EMAILED = `grants.message_email e
  JOIN grants.application_message l ON l.thread_id = e.thread_id
  LEFT JOIN grants.message_email_file f ON f.email_id = e.id`;

/** A record of one of the charity's own projects. */
const onProject = (table: string, param: string) =>
  of(table, { [param]: 'id', projectId: 'project_id' });

/** The same record as its applicant reaches it. */
const onApplication = (table: string, param: string): Place => ({
  from: table,
  ids: { [param]: 'id', applicationId: 'application_id' },
  person: applicantOf('application_id'),
});

/** An application with a row of this table, as its applicant reaches it. */
const ofApplication = (table: string): Place => ({
  from: table,
  ids: { applicationId: 'application_id' },
  person: applicantOf('application_id'),
});

function applicantOf(application: string): string {
  return `(SELECT a.applicant_person_id FROM grants.application a WHERE a.id = ${application})`;
}

/** A volunteer's own record, as they reach it in the portal. Many volunteers never sign in. */
const ofVolunteer = (table: string, param: string, column = 'id'): Place => ({
  from: table,
  ids: { [param]: column },
  where: `EXISTS (SELECT FROM party.person p WHERE p.id = ${volunteerOf('volunteer_id')} AND p.user_id IS NOT NULL)`,
  person: volunteerOf('volunteer_id'),
});

function volunteerOf(volunteer: string): string {
  return `(SELECT v.person_id FROM volunteers.volunteer v WHERE v.id = ${volunteer})`;
}

/** A candidate's own record, as they reach it in the portal. Many never sign in. */
const ofCandidate = (from: string, ids: Record<string, string>, candidate: string): Place => ({
  from,
  ids: { candidateId: candidate, ...ids },
  where: `EXISTS (SELECT FROM party.person p
           WHERE p.id = ${candidateIn(candidate)} AND p.user_id IS NOT NULL)`,
  person: candidateIn(candidate),
});

function candidateIn(candidate: string): string {
  return `(SELECT applied.person_id FROM people.candidate applied WHERE applied.id = ${candidate})`;
}

/** A candidate as someone on the vacancy's panel scores them, at the step they are at. */
const onPanel = (step: 'sift' | 'interview'): Place => ({
  from: `people.panel_member s JOIN people.vacancy v ON v.id = s.vacancy_id
    JOIN people.candidate c ON c.vacancy_id = v.id JOIN people.stage t ON t.id = c.stage_id
    LEFT JOIN people.document d ON d.candidate_id = c.id`,
  ids: { candidateId: 'c.id', fileId: 'd.file_id' },
  where:
    step === 'sift'
      ? "s.sifts AND v.sift_finished_at IS NULL AND t.kind = 'sift'"
      : "s.interviews AND t.kind = 'interview' AND d.file_id IS NOT NULL",
  membership: 's.membership_id',
});

/** A member's own record, as they reach it in the portal. Few of the demo's members sign in. */
const ofMember = (
  from: string,
  ids: Record<string, string>,
  member: string,
  where = '',
): Place => ({
  from,
  ids,
  where: `EXISTS (SELECT FROM party.person p WHERE p.id = ${memberIs(member)} AND p.user_id IS NOT NULL)${where}`,
  person: memberIs(member),
});

function memberIs(member: string): string {
  return `(SELECT belongs.person_id FROM membership.member belongs WHERE belongs.id = ${member})`;
}

/** What the funder's trustee reaches in the portal, with the account that took up the invitation. */
const ofTrustee = (from: string, param: string, where?: string): Place => ({
  ...of(from, { [param]: 'id' }, where),
  membership: "(SELECT membership_id FROM governance.trustee_access WHERE status = 'active')",
});

const TRUSTEE = "(SELECT person_id FROM governance.trustee_access WHERE status = 'active')";

/** A policy anyone may read, and with a file where the route sends one. */
const inForce = (file = ''): string =>
  `retired_on IS NULL AND EXISTS (SELECT FROM governance.policy_version v
     WHERE v.policy_id = policy.id AND v.effective_on <= current_date${file})`;
const withFile = ' AND v.file_id IS NOT NULL';

const evidence = (table: string, owner: string, column: string) =>
  of(table, { [owner]: column, fileId: 'file_id' });

/** A job's request, which only the member who made it reads. */
const job = (kind: string): Place => ({
  from: 'app.job_request',
  ids: { requestId: 'id' },
  where: `kind = '${kind}'`,
  membership: 'requested_by',
});

/** Cases any member who works on cases can open and still change. */
const onTheCase = (column: string) =>
  `${column} IN (SELECT id FROM cases.case
    WHERE NOT restricted AND state = 'open' AND erased_at IS NULL)`;
const onCase = (from: string, name: string): Place =>
  of(from, { caseId: 'case_id', [name]: 'id' }, onTheCase('case_id'));

export const places: Readonly<Record<string, Place>> = {
  // Grants.
  '/console/programmes/:programmeId': of('grants.programme', { programmeId: 'id' }),
  '/console/rounds/:roundId': of('grants.round', { roundId: 'id' }),
  '/console/rounds/:roundId/stages': of('grants.stage', { roundId: 'round_id', stageId: 'id' }),
  '/console/rounds/:roundId/invitations/:invitationId': of('grants.round_invitation', {
    roundId: 'round_id',
    invitationId: 'id',
  }),
  '/console/rounds/:roundId/reviewers/:membershipId': of('grants.reviewer', {
    roundId: 'round_id',
    membershipId: 'membership_id',
  }),
  '/console/stages/:stageId': of('grants.stage', { stageId: 'id' }),
  '/console/stages/:stageId/rubric': of('grants.rubric_criterion', {
    stageId: 'stage_id',
    criterionId: 'id',
  }),
  '/console/form-versions/:formVersionId': of('grants.form_version', { formVersionId: 'id' }),
  '/console/submissions/:submissionId': of(
    'grants.application',
    { submissionId: 'id' },
    "status = 'submitted'",
  ),
  '/console/submissions/:submissionId/conditions/:conditionId': onSubmission(
    'grants.award_condition',
    'conditionId',
  ),
  '/console/submissions/:submissionId/conversations/:conversationId': onSubmission(
    'grants.application_message',
    'conversationId',
    'thread_id',
  ),
  '/console/submissions/:submissionId/conversations/:conversationId/emails/:emailId': of(
    EMAILED,
    { submissionId: 'l.application_id', conversationId: 'e.thread_id', emailId: 'e.id' },
    "e.state = 'waiting'",
  ),
  '/console/submissions/:submissionId/conversations/:conversationId/files/:fileId': of(
    EMAILED,
    { submissionId: 'l.application_id', conversationId: 'e.thread_id', fileId: 'f.file_id' },
    'f.file_id IS NOT NULL',
  ),
  '/console/submissions/:submissionId/messages/:messageId/changes': of(
    'app.message m JOIN grants.application_message l ON l.thread_id = m.thread_id',
    { submissionId: 'l.application_id', messageId: 'm.id' },
    "m.side = 'applicant'",
  ),
  '/console/submissions/:submissionId/decision/email': of(
    'grants.decision_email e JOIN grants.decision d ON d.id = e.decision_id',
    { submissionId: 'd.application_id' },
  ),
  '/console/submissions/:submissionId/fellowship': of('grants.fellowship', {
    submissionId: 'application_id',
  }),
  '/console/submissions/:submissionId/fellowship/people/:fellowshipPersonId': of(
    'grants.fellowship_person p JOIN grants.fellowship f ON f.id = p.fellowship_id',
    { submissionId: 'f.application_id', fellowshipPersonId: 'p.id' },
  ),
  '/console/submissions/:submissionId/fellowship/reviews/:fellowshipReviewId': of(
    'grants.fellowship_review r JOIN grants.fellowship f ON f.id = r.fellowship_id',
    { submissionId: 'f.application_id', fellowshipReviewId: 'r.id' },
  ),
  '/console/submissions/:submissionId/files/:fileId': of('grants.application_file', {
    submissionId: 'application_id',
    fileId: 'file_id',
  }),
  '/console/submissions/:submissionId/lifecycle/roles/:roleId': onSubmission(
    'grants.grant_role',
    'roleId',
  ),
  '/console/submissions/:submissionId/partners/:partnerId': onSubmission(
    'grants.application_partner',
    'partnerId',
  ),
  '/console/submissions/:submissionId/payments/:paymentId': onSubmission(
    'grants.payment',
    'paymentId',
  ),
  '/console/submissions/:submissionId/progress-reports/:reportId': onSubmission(
    'grants.progress_report',
    'reportId',
  ),
  '/console/submissions/:submissionId/repayments/:repaymentId': onSubmission(
    'grants.repayment',
    'repaymentId',
  ),
  '/console/submissions/:submissionId/revisions/:revisionId': onSubmission(
    'grants.application_revision',
    'revisionId',
  ),
  '/console/submissions/:submissionId/references': of(
    'grants.reference',
    { submissionId: 'application_id' },
    "status = 'asked'",
  ),
  '/console/submissions/:submissionId/referees/:refereeId': of('grants.named_referee', {
    submissionId: 'application_id',
    refereeId: 'id',
  }),
  '/console/submissions/:submissionId/references/:referenceId': of(
    'grants.reference',
    { submissionId: 'application_id', referenceId: 'id' },
    "status = 'asked'",
  ),
  '/console/submissions/:submissionId/risks/:riskId': onSubmission('grants.risk', 'riskId'),
  '/console/submissions/:submissionId/stage-moves/:moveId': onSubmission(
    'grants.stage_move',
    'moveId',
  ),
  '/console/submissions/:submissionId/variation-requests/:requestId': onSubmission(
    'grants.variation_request',
    'requestId',
  ),
  '/console/submissions/:submissionId/variations/:variationId': onSubmission(
    'grants.variation',
    'variationId',
  ),
  '/console/reviews/:assignmentId': {
    from: 'grants.assignment',
    ids: { assignmentId: 'id' },
    membership: 'reviewer_membership_id',
  },
  '/console/assignments/:assignmentId': of('grants.assignment', { assignmentId: 'id' }),
  '/console/adjustments/:adjustmentId': of('grants.adjustment', { adjustmentId: 'id' }),
  '/console/application-handovers/:handoverId': of('grants.application_handover', {
    handoverId: 'id',
  }),
  '/console/assisted-applications/:applicationId': of(
    'grants.application',
    { applicationId: 'id' },
    "submission_route = 'assisted'",
  ),
  '/console/audit-samples/:sampleId': of('grants.audit_sample', { sampleId: 'id' }),
  '/console/audit-samples/:sampleId/grants/:submissionId': of('grants.audit_sample_grant', {
    sampleId: 'sample_id',
    submissionId: 'application_id',
  }),
  '/console/documents/links/:linkId': of('grants.document_link', { linkId: 'id' }),
  '/console/documents/files/:documentId': of(
    'grants.historic_file',
    { documentId: 'id' },
    'file_id IS NOT NULL',
  ),
  '/console/historic-files/:documentId': of('grants.historic_file', { documentId: 'id' }),
  // A file sent in parts is only for the member who began it.
  '/console/historic-files/:documentId/uploads/:uploadId': {
    from: `app.file_upload u JOIN app.file_upload_part p ON p.file_id = u.id
             JOIN grants.historic_file h ON u.target = 'grants.historic_file:' || h.id`,
    ids: { documentId: 'h.id', uploadId: 'u.id', partId: 'p.id' },
    membership: 'u.created_by',
  },
  '/console/historic-imports/:importId': of('grants.historic_import', { importId: 'id' }),
  '/console/history-imports/:importId': of('grants.history_import', { importId: 'id' }),
  '/console/labels/:labelId': of('grants.label', { labelId: 'id' }),
  '/console/import-sources/:sourceId': of('app.import_source', { sourceId: 'id' }),
  '/console/import-matchings/:matchingId': of('app.import_matching', { matchingId: 'id' }),
  '/console/saved-views/:viewId': {
    from: 'grants.saved_view',
    ids: { viewId: 'id' },
    membership: 'created_by',
  },

  // Organisations, people and CRM.
  '/console/organisations/:organisationId': of('party.organisation', { organisationId: 'id' }),
  '/console/organisations/:organisationId/identifiers/:identifierId': of(
    'party.organisation_identifier',
    { organisationId: 'organisation_id', identifierId: 'id' },
  ),
  '/console/organisation-change-requests/:requestId': of('party.organisation_change_request', {
    requestId: 'id',
  }),
  '/console/people/:personId': of('party.person', { personId: 'id' }),
  '/console/parties/:partyId': of('party.organisation', { partyId: 'id' }),
  '/console/relationships/:relationshipId': of('party.relationship', { relationshipId: 'id' }),
  '/console/crm/organisations/:organisationId': of('party.organisation', { organisationId: 'id' }),
  '/console/crm/people/:personId': of('party.person', { personId: 'id' }),
  '/console/crm/grants/:applicationId': of(
    'grants.application',
    { applicationId: 'id' },
    "status = 'submitted'",
  ),
  '/console/crm/parties/:partyId': of('party.organisation', { partyId: 'id' }),
  '/console/crm/parties/:partyId/external-references/:referenceId': of('crm.external_reference', {
    partyId: 'party_id',
    referenceId: 'id',
  }),
  '/console/crm/parties/:partyId/relationships/:relationshipId': of('crm.relationship', {
    partyId: 'from_party_id',
    relationshipId: 'id',
  }),
  '/console/crm/emails/:emailId': of('crm.logged_email', { emailId: 'id' }),
  '/console/crm/emails/:emailId/files/:fileId': evidence(
    'crm.logged_email_file',
    'emailId',
    'email_id',
  ),
  '/console/crm/imports/:importId': of('crm.import_job', { importId: 'id' }),
  '/console/crm/lists/:listId': of('crm.list', { listId: 'id' }),
  '/console/crm/merges/:mergeRecordId': of('crm.merge_record', { mergeRecordId: 'id' }),
  '/console/crm/relationship-kinds/:kindId': of('crm.relationship_kind', { kindId: 'id' }),
  '/console/crm/segments/:segmentId': of('crm.segment', { segmentId: 'id' }),

  // Due Diligence.
  '/console/applications/:applicationId': of(
    'grants.application',
    { applicationId: 'id' },
    "status = 'submitted'",
  ),
  '/console/applications/:applicationId/checklists/:checklistId': of('assure.checklist_response', {
    applicationId: 'application_id',
    checklistId: 'checklist_id',
  }),
  '/console/applications/:applicationId/checklists/:checklistId/files/:fileId': of(
    'assure.checklist_response r JOIN assure.checklist_response_file f ON f.response_id = r.id',
    { applicationId: 'r.application_id', checklistId: 'r.checklist_id', fileId: 'f.file_id' },
  ),
  '/console/checklists/:checklistId': of('assure.checklist', { checklistId: 'id' }),
  '/console/duplicate-flags/:flagId': of('assure.duplicate_flag', { flagId: 'id' }),
  '/console/lookups/:snapshotId': of('assure.lookup_snapshot', { snapshotId: 'id' }),
  '/console/lookup-officers/:officerId': of('assure.lookup_officer', { officerId: 'id' }),
  '/console/screening-matches/:matchId': of('assure.screening_match', { matchId: 'id' }),
  '/console/screening-runs/:runId': of('assure.screening_run', { runId: 'id' }),
  '/console/visits/:visitId': of('assure.monitoring_visit', { visitId: 'id' }),
  '/console/visits/:visitId/evidence/:fileId': evidence(
    'assure.visit_evidence',
    'visitId',
    'visit_id',
  ),

  // Field App. A phone, and what is out on it, are only for the member who set it up.
  '/console/my-phones/:deviceId': {
    from: 'field.device',
    ids: { deviceId: 'id' },
    where: 'stopped_at IS NULL',
    membership: 'membership_id',
  },
  '/console/field-phones/:deviceId': of('field.device', { deviceId: 'id' }),
  '/console/field-packets/:packetId': {
    from: 'field.packet',
    ids: { packetId: 'id' },
    where: 'closed_at IS NULL',
    membership: 'membership_id',
  },
  '/console/field-sends/:submissionId': of('field.submission', { submissionId: 'id' }),

  // Changes an agent proposed, which the member it acts for can take back.
  '/console/agent-proposals/:proposalId': {
    from: 'connect.agent_proposal',
    ids: { proposalId: 'id' },
    where: "state = 'waiting'",
    membership: 'membership_id',
  },

  // Case Management.
  '/console/cases/:caseId': of('cases.case', { caseId: 'id' }, onTheCase('id')),
  '/console/cases/:caseId/assessments/:assessmentId': onCase('cases.assessment', 'assessmentId'),
  '/console/cases/:caseId/documents/:documentId': onCase('cases.document', 'documentId'),
  '/console/cases/:caseId/people/:accessId': onCase('cases.case_access', 'accessId'),
  '/console/cases/:caseId/copy-requests/:requestId': onCase('cases.copy_request', 'requestId'),
  '/console/cases/:caseId/goals/:goalId': onCase('cases.goal', 'goalId'),
  '/console/cases/:caseId/actions/:actionId': onCase('cases.action', 'actionId'),
  '/console/cases/:caseId/appointments/:appointmentId': onCase(
    'cases.appointment',
    'appointmentId',
  ),
  '/console/cases/:caseId/flags/:flagId': onCase('cases.flag', 'flagId'),
  '/console/case-services/:serviceId': of('cases.service', { serviceId: 'id' }),
  '/console/case-assessment-forms/:formId': of('cases.assessment_form', { formId: 'id' }),
  '/console/break-glass-reviews/:grantId': of('app.break_glass', { grantId: 'id' }),

  // Payments.
  '/console/payments/bank-details/:versionId': of('finance.bank_account_version', {
    versionId: 'id',
  }),
  '/console/payments/payees/:partyId': of('finance.payment_request', { partyId: 'payee_party_id' }),
  '/console/payments/requests/:requestId': of('finance.payment_request', { requestId: 'id' }),
  '/console/payments/runs/:runId': of('finance.payment_run', { runId: 'id' }),
  '/console/payments/runs/:runId/payments/:requestId': of('finance.payment_run_item', {
    runId: 'run_id',
    requestId: 'request_id',
  }),
  '/console/payments/bank/lines/:lineId': of('finance.bank_line', { lineId: 'id' }),
  '/console/payments/owed/:owedId': of('finance.owed', { owedId: 'id' }),
  '/console/payments/owed/:owedId/receipts/:receiptId': of('finance.owed_receipt', {
    owedId: 'owed_id',
    receiptId: 'id',
  }),
  '/console/payments/owed/:owedId/write-offs/:writeOffId': of('finance.owed_write_off', {
    owedId: 'owed_id',
    writeOffId: 'id',
  }),
  '/console/payments/accounts-link/records/:recordId': of('finance.accounts_record', {
    recordId: 'id',
  }),
  '/console/payments/accounts-link/files/:fileId': of('finance.accounts_file', { fileId: 'id' }),

  // Activities.
  '/console/projects/:projectId': of('dca.project', { projectId: 'id' }, 'closed_at IS NULL'),
  '/console/projects/:projectId/milestones/:milestoneId': onProject('dca.milestone', 'milestoneId'),
  '/console/projects/:projectId/team/:teamMemberId': onProject('dca.team_member', 'teamMemberId'),
  '/console/projects/:projectId/partners/:partnerId': onProject('dca.partner', 'partnerId'),
  '/console/projects/:projectId/costs/:costId': onProject('dca.cost', 'costId'),
  '/console/projects/:projectId/documents/:documentId': onProject('dca.document', 'documentId'),
  '/console/purchases/:purchaseId': of('dca.purchase', { purchaseId: 'id' }),
  '/console/purchases/:purchaseId/quotes/:quoteId': of('dca.quote', {
    purchaseId: 'purchase_id',
    quoteId: 'id',
  }),
  '/console/purchases/:purchaseId/approvals/:purchaseApprovalId': of('dca.purchase_approval', {
    purchaseId: 'purchase_id',
    purchaseApprovalId: 'id',
  }),
  '/console/supplier-contracts/:supplierContractId': of('dca.contract', {
    supplierContractId: 'id',
  }),
  '/console/supplier-contracts/:supplierContractId/payments/:contractPaymentId': of(
    'dca.contract_payment',
    { supplierContractId: 'contract_id', contractPaymentId: 'id' },
  ),
  '/console/grantee-support/:supportId': of('dca.support', { supportId: 'id' }),
  '/console/grantees/:granteeId': of('dca.support', { granteeId: 'grantee_party_id' }),
  '/console/activity-shared-costs/:sharedCostId': of('dca.shared_cost', { sharedCostId: 'id' }),

  // Fundraising.
  '/console/supporters/:supporterId': of(
    'fundraising.gift',
    { supporterId: 'donor_party_id' },
    'donor_party_id IS NOT NULL',
  ),
  '/console/gifts/:giftId': of('fundraising.gift', { giftId: 'id' }),
  '/console/promised-gifts/:promiseId': of('fundraising.promise', { promiseId: 'id' }),
  '/console/legacies/:legacyId': of('fundraising.legacy', { legacyId: 'id' }),
  '/console/fundraising-campaigns/:campaignId': of('fundraising.campaign', { campaignId: 'id' }),
  '/console/fundraising-asks/:askId': of('fundraising.ask', { askId: 'id' }),
  '/console/gift-aid-declarations/:declarationId': of('fundraising.declaration', {
    declarationId: 'id',
  }),
  '/console/gift-aid-claims/:claimId': of('fundraising.claim', { claimId: 'id' }),
  '/console/gift-aid-claims/:claimId/lines/:claimLineId': of('fundraising.claim_line', {
    claimId: 'claim_id',
    claimLineId: 'id',
  }),
  '/console/payment-sources/:paymentSourceId': of('fundraising.payment_source', {
    paymentSourceId: 'id',
  }),
  '/console/gift-payments/:paymentId': of('fundraising.payment', { paymentId: 'id' }),
  '/console/deposits/:depositId': of('fundraising.deposit', { depositId: 'id' }),
  '/console/supporter-letters/:letterId': of('fundraising.letter', { letterId: 'id' }),

  // Fund Accounting.
  '/console/fund-periods/:periodId': of('funds.period', { periodId: 'id' }),
  '/console/funds/:fundId': of('funds.fund', { fundId: 'id' }),
  '/console/funds/:fundId/accounts-figures/:figureId': of('funds.accounts_figure', {
    fundId: 'fund_id',
    figureId: 'id',
  }),
  '/console/funds/:fundId/budgets/:periodId': of('funds.budget', {
    fundId: 'fund_id',
    periodId: 'period_id',
  }),
  '/console/funds/:fundId/entries/:entryId': of('funds.entry', {
    fundId: 'fund_id',
    entryId: 'id',
  }),
  '/console/funds/:fundId/charges/:fundChargeId': of('funds.fund_charge', {
    fundId: 'fund_id',
    fundChargeId: 'id',
  }),
  '/console/fund-charge-rules/:ruleId': of('funds.charge_rule', { ruleId: 'id' }),
  // An award's own id is its submission's.
  '/console/award-funds/:awardId/donor-views': of('funds.donor_view', { awardId: 'source_id' }),
  '/console/award-funds/:awardId/donor-views/:viewId': of('funds.donor_view', {
    awardId: 'source_id',
    viewId: 'id',
  }),
  '/console/award-funds/:awardId': of('grants.payment', { awardId: 'application_id' }),
  '/console/award-funds/:awardId/payments/:paymentId': of('grants.payment', {
    awardId: 'application_id',
    paymentId: 'id',
  }),
  '/console/fund-moves/:moveId': of('funds.budget_move', { moveId: 'id' }),

  // Volunteers.
  '/console/volunteering/claims/:claimId': of('volunteers.expense_claim', { claimId: 'id' }),
  '/console/volunteering/claims/:claimId/receipts/:fileId': evidence(
    'volunteers.receipt',
    'claimId',
    'claim_id',
  ),
  '/console/volunteering/hours/:hoursId': of('volunteers.hours', {
    hoursId: 'id',
    volunteerId: 'volunteer_id',
    roleId: 'role_id',
  }),
  '/console/volunteering/involvements/:involvementId': of('volunteers.involvement', {
    involvementId: 'id',
  }),
  '/console/volunteering/roles/:roleId': of('volunteers.role', { roleId: 'id' }),
  '/console/volunteering/shifts/:shiftId': of('volunteers.shift', { shiftId: 'id' }),
  '/console/volunteering/volunteers/:volunteerId': of('volunteers.volunteer', {
    volunteerId: 'id',
  }),
  '/console/volunteering/volunteers/:volunteerId/evidence/:evidenceId': of('volunteers.evidence', {
    volunteerId: 'volunteer_id',
    evidenceId: 'id',
  }),
  '/console/volunteering/volunteers/:volunteerId/thanks/:thanksId': of('volunteers.thanks', {
    volunteerId: 'volunteer_id',
    thanksId: 'id',
  }),
  '/portal/volunteering/claims/:claimId': ofVolunteer('volunteers.expense_claim', 'claimId'),
  '/portal/volunteering/claims/:claimId/receipts/:fileId': {
    ...ofVolunteer('volunteers.receipt r JOIN volunteers.expense_claim c ON c.id = r.claim_id', ''),
    ids: { claimId: 'r.claim_id', fileId: 'r.file_id' },
  },
  '/portal/volunteering/hours/:hoursId': ofVolunteer('volunteers.hours', 'hoursId'),
  '/portal/volunteering/involvements/:involvementId': ofVolunteer(
    'volunteers.involvement',
    'involvementId',
  ),
  '/portal/volunteering/roles/:roleId': of('volunteers.role', { roleId: 'id' }, "status = 'open'"),
  '/portal/volunteering/shifts/:shiftId/place': ofVolunteer(
    'volunteers.booking',
    'shiftId',
    'shift_id',
  ),

  // Recruitment.
  '/console/recruitment/vacancies/:vacancyId': of('people.vacancy', { vacancyId: 'id' }),
  '/console/recruitment/candidates/:candidateId': of(
    'people.candidate',
    { candidateId: 'id' },
    'cleared_at IS NULL',
  ),
  '/console/recruitment/candidates/:candidateId/files/:fileId': of('people.document', {
    candidateId: 'candidate_id',
    fileId: 'file_id',
  }),
  '/console/recruitment/candidates/:candidateId/checks/:itemId': of('people.offer_check', {
    candidateId: 'candidate_id',
    itemId: 'item_id',
  }),
  '/console/recruitment/candidates/:candidateId/references': of(
    'people.candidate',
    { candidateId: 'id' },
    'ended_at IS NULL',
  ),
  '/console/recruitment/candidates/:candidateId/referees/:refereeId': of('people.named_referee', {
    candidateId: 'candidate_id',
    refereeId: 'id',
  }),
  '/console/recruitment/candidates/:candidateId/references/:referenceId': of(
    'people.reference',
    { candidateId: 'candidate_id', referenceId: 'id' },
    "status = 'asked'",
  ),
  '/console/recruitment/candidates/:candidateId/sheets/:sheetId': of(
    'people.sheet',
    { candidateId: 'candidate_id', sheetId: 'id' },
    'submitted_at IS NOT NULL',
  ),
  '/console/recruitment/vacancies/:vacancyId/selection': of('people.criterion', {
    vacancyId: 'vacancy_id',
    criterionId: 'id',
  }),
  '/console/recruitment/vacancies/:vacancyId/questions': of('people.question', {
    vacancyId: 'vacancy_id',
    questionId: 'id',
    criterionId: 'criterion_id',
  }),
  '/console/recruitment/interviews/:slotId': of('people.slot', { slotId: 'id' }),
  '/console/recruitment/interviews/:slotId/candidate': of(
    `people.slot s JOIN people.candidate c ON c.vacancy_id = s.vacancy_id
       AND c.stage_id = s.stage_id`,
    { slotId: 's.id', candidateId: 'c.id' },
    's.candidate_id IS NULL AND s.starts_at > now()',
  ),
  '/console/recruitment/scoring/:candidateId': onPanel('sift'),
  '/console/recruitment/scoring-files/:candidateId/:fileId': onPanel('interview'),
  '/portal/recruitment/jobs/:vacancyId': of(
    'people.vacancy',
    { vacancyId: 'id' },
    "status = 'open' AND coalesce(closes_at, 'infinity') > now()",
  ),
  '/portal/recruitment/applications/:candidateId': ofCandidate(
    'people.candidate',
    {},
    'candidate.id',
  ),
  '/portal/recruitment/applications/:candidateId/documents/:itemId': ofCandidate(
    'people.document',
    { itemId: 'item_id' },
    'candidate_id',
  ),
  '/portal/recruitment/applications/:candidateId/files/:fileId': ofCandidate(
    'people.document',
    { fileId: 'file_id' },
    'candidate_id',
  ),
  '/portal/recruitment/applications/:candidateId/referees/:refereeId': ofCandidate(
    'people.named_referee',
    { refereeId: 'id' },
    'candidate_id',
  ),
  '/portal/recruitment/applications/:candidateId/interviews/:slotId': ofCandidate(
    'people.candidate c JOIN people.slot s ON s.vacancy_id = c.vacancy_id AND s.candidate_id IS NULL',
    { slotId: 's.id' },
    'c.id',
  ),
  '/portal/recruitment/applications/:candidateId/equality': ofCandidate(
    'people.monitoring_response',
    {},
    'candidate_id',
  ),
  '/portal/recruitment/applications/:candidateId/offer': ofCandidate(
    'people.offer',
    {},
    'candidate_id',
  ),

  // Membership.
  '/console/membership/organisations/:organisationId/contacts': of(
    'membership.member',
    { organisationId: 'organisation_id' },
    'organisation_id IS NOT NULL',
  ),
  '/console/membership/members/:memberId': of(
    'membership.member',
    { memberId: 'id' },
    "status = 'member'",
  ),
  '/console/membership/members/:memberId/evidence/:fileId': of('membership.evidence', {
    memberId: 'member_id',
    fileId: 'file_id',
  }),
  '/console/membership/applications/:applicationId': of(
    'membership.application',
    { applicationId: 'id' },
    "status = 'waiting'",
  ),
  '/console/membership/charges/:chargeId': of(
    'membership.charge',
    { chargeId: 'id' },
    "status = 'open'",
  ),
  '/console/membership/charges/:chargeId/payments/:paymentId': of(
    'membership.payment',
    { chargeId: 'charge_id', paymentId: 'id' },
    "kind = 'payment'",
  ),
  '/console/membership/events/:eventId': of('membership.event', { eventId: 'id' }),
  '/console/membership/events/:eventId/bookings/:bookingId': of('membership.booking', {
    eventId: 'event_id',
    bookingId: 'id',
  }),
  '/console/membership/events/:eventId/attendance': of('membership.booking', {
    eventId: 'event_id',
    bookingId: 'id',
  }),
  '/console/membership/reviews/:reviewId': of(
    'membership.review',
    { reviewId: 'id' },
    'closed_at IS NULL',
  ),
  '/console/membership/reviews/:reviewId/members/:memberId': of(
    'membership.review_member',
    { reviewId: 'review_id', memberId: 'member_id' },
    "status = 'returned'",
  ),
  '/portal/membership/:memberId': ofMember(
    'membership.member own',
    { memberId: 'own.id' },
    'own.id',
  ),
  '/portal/membership/:memberId/application': ofMember(
    'membership.application',
    { memberId: 'member_id' },
    'member_id',
    " AND status = 'waiting'",
  ),
  '/portal/membership/grades/:gradeId': of(
    'membership.grade',
    { gradeId: 'id' },
    'open AND archived_at IS NULL',
  ),
  '/portal/membership/events/:eventId/place': ofMember(
    'membership.booking',
    { eventId: 'event_id', memberId: 'member_id' },
    'member_id',
  ),
  '/portal/membership/development/activities/:activityId': ofMember(
    'membership.activity',
    { activityId: 'id' },
    'member_id',
  ),
  '/portal/membership/development/activities/:activityId/files/:fileId': ofMember(
    'membership.evidence',
    { activityId: 'activity_id', fileId: 'file_id' },
    'member_id',
  ),
  '/portal/membership/development/goals/:goalId': ofMember(
    'membership.goal',
    { goalId: 'id' },
    'member_id',
  ),
  '/portal/membership/development/reviews/:reviewId': ofMember(
    'membership.review_member',
    { reviewId: 'review_id' },
    'member_id',
  ),

  // Community votes.
  '/console/votes/:voteId': of('grants.vote', { voteId: 'id' }),
  '/console/votes/:voteId/options/:voteOptionId': of('grants.vote_option', {
    voteId: 'vote_id',
    voteOptionId: 'id',
  }),
  '/console/votes/:voteId/voters/:voterId': of('grants.vote_voter', {
    voteId: 'vote_id',
    voterId: 'id',
  }),

  // Organisation Profile: the funder's own, and those it asked for.
  '/console/organisation-profile/:profileId': of('passport.profile', { profileId: 'id' }),
  '/console/organisation-profile/extra-details/:detailId': of('passport.extra_detail', {
    detailId: 'id',
  }),
  '/console/organisation-profile/people/:entryId': of('passport.profile_person', { entryId: 'id' }),
  '/console/organisation-profile/years/:yearId': of('passport.profile_year', { yearId: 'id' }),
  '/console/organisation-profile/bank-evidence/:accountId': of('passport.bank_evidence', {
    accountId: 'id',
  }),
  '/console/organisation-profile/document-kinds/:kindId': of('passport.document_kind', {
    kindId: 'id',
  }),
  '/console/organisation-profile/documents/:documentId': of('passport.document', {
    documentId: 'id',
  }),
  '/console/organisation-profile/documents/:documentId/versions/:versionId': of(
    'passport.document_version',
    { documentId: 'document_id', versionId: 'id' },
  ),
  '/console/profile-shares/:shareId': of('passport.share', { shareId: 'id' }),
  '/console/profile-connections/:connectionId': of('passport.funder_connection', {
    connectionId: 'id',
  }),
  '/console/profile-requests/:requestId': of('passport.profile_request', { requestId: 'id' }),
  '/console/received-profiles/:receivedId': of('passport.received_profile', { receivedId: 'id' }),
  '/console/received-profiles/:receivedId/documents/:documentId': of(
    'passport.received_document',
    { receivedId: 'received_id', documentId: 'id' },
    'file_id IS NOT NULL',
  ),
  '/console/received-profiles/:receivedId/people/:entryId': of('passport.received_person', {
    receivedId: 'received_id',
    entryId: 'id',
  }),
  '/console/profile-request-templates/:templateId': of('passport.request_template', {
    templateId: 'id',
  }),

  // Governance.
  '/console/board-risks/:riskId': of('governance.risk', { riskId: 'id' }),
  '/console/incidents/:incidentId': of('governance.incident', { incidentId: 'id' }),
  '/console/incidents/:incidentId/notices/:noticeId': of('governance.incident_notice', {
    incidentId: 'incident_id',
    noticeId: 'id',
  }),
  '/console/policies/:policyId': of('governance.policy', { policyId: 'id' }),
  '/console/policies/:policyId/versions/:versionId': of(
    'governance.policy_version',
    { policyId: 'policy_id', versionId: 'id' },
    'file_id IS NOT NULL',
  ),
  '/console/policy-library/:policyId': of('governance.policy', { policyId: 'id' }, inForce()),
  '/console/policy-library/:policyId/file': of(
    'governance.policy',
    { policyId: 'id' },
    inForce(withFile),
  ),
  // Only the person who declared an interest ends it here, and staff do so in the console.
  '/console/own-interests/:interestId': {
    from: `governance.declared_interest i
      JOIN party.person p ON p.id = i.person_id JOIN app.membership m ON m.user_id = p.user_id`,
    ids: { interestId: 'i.id' },
    where: "NOT m.roles && ARRAY['applicant', 'trustee']",
    membership: 'm.id',
  },
  // An invitation nobody has taken up, so the trustee's own pages stay open.
  '/console/trustee-access/:accessId': of(
    'governance.trustee_access',
    { accessId: 'id' },
    "status = 'invited'",
  ),
  '/portal/board/meetings/:meetingId': ofTrustee(
    'governance.meeting',
    'meetingId',
    `EXISTS (SELECT FROM governance.board_member s
       WHERE s.board_id = meeting.board_id AND s.person_id = ${TRUSTEE})`,
  ),
  '/portal/board/proposals/:proposalId': ofTrustee(
    'governance.proposal',
    'proposalId',
    `status = 'open' AND EXISTS (SELECT FROM governance.board_member s
       WHERE s.board_id = proposal.board_id AND s.person_id = ${TRUSTEE})`,
  ),
  '/portal/board/policies/:policyId': ofTrustee('governance.policy', 'policyId', inForce()),
  '/portal/board/policies/:policyId/file': ofTrustee(
    'governance.policy',
    'policyId',
    inForce(withFile),
  ),
  '/portal/board/interests/:interestId': ofTrustee(
    'governance.declared_interest',
    'interestId',
    `person_id = ${TRUSTEE}`,
  ),
  '/console/boards/:boardId': of('governance.board', { boardId: 'id' }),
  '/console/board-members/:memberId': of('governance.board_member', { memberId: 'id' }),
  '/console/board-meetings/:meetingId': of('governance.meeting', { meetingId: 'id' }),
  '/console/board-proposals/:proposalId': of(
    'governance.proposal',
    { proposalId: 'id' },
    "status = 'open'",
  ),
  '/console/board-decisions/:decisionId': of('governance.decision_record', { decisionId: 'id' }),
  '/console/declared-interests/:interestId': of('governance.declared_interest', {
    interestId: 'id',
  }),
  '/console/delegation-rules/:ruleId': of('governance.delegation_rule', { ruleId: 'id' }),

  // Data Protection.
  '/console/breaches/:breachId': of('privacy.breach', { breachId: 'id' }),
  '/console/dpias/:dpiaId': of('privacy.dpia', { dpiaId: 'id' }),
  '/console/processing-activities/:activityId': of('privacy.processing_activity', {
    activityId: 'id',
  }),
  '/console/processors/:processorId': of('privacy.processor', { processorId: 'id' }),
  '/console/rights-requests/:requestId': of('privacy.rights_request', { requestId: 'id' }),
  '/console/rights-requests/:requestId/erasure': of(
    'privacy.rights_request',
    { requestId: 'id' },
    'erasure_job_request_id IS NOT NULL',
  ),
  '/console/rights-requests/:requestId/export': of(
    'privacy.rights_request',
    { requestId: 'id' },
    'export_job_request_id IS NOT NULL',
  ),
  '/console/rights-requests/:requestId/files/:fileId': evidence(
    'privacy.request_file',
    'requestId',
    'request_id',
  ),
  '/console/rights-requests/:requestId/tasks/:taskId': of('privacy.request_task', {
    requestId: 'request_id',
    taskId: 'id',
  }),
  '/console/legal-holds/:holdId': of('privacy.legal_hold', { holdId: 'id' }),
  '/console/subject-access-requests/:requestId': job('subject_access'),
  '/console/erasure-requests/:requestId': job('erasure'),

  // Communications.
  '/console/mailings/:mailingId': of('engage.mailing', { mailingId: 'id' }),
  '/console/mailing-templates/:templateId': of('engage.mailing_template', { templateId: 'id' }),
  '/console/mailing-service/shares/:shareId': of(
    'engage.service_share',
    { shareId: 'id' },
    'ended_at IS NULL',
  ),
  '/console/events/:eventId': of('engage.event', { eventId: 'id' }),
  '/console/events/:eventId/attendees/:attendeeId': of('engage.event_attendee', {
    eventId: 'event_id',
    attendeeId: 'id',
  }),
  '/console/stories/:storyId': of('engage.story', { storyId: 'id' }),
  '/console/stories/:storyId/consents/:consentId': of('engage.story_consent', {
    storyId: 'story_id',
    consentId: 'id',
  }),
  '/console/stories/:storyId/pictures/:pictureId': of('engage.story_picture', {
    storyId: 'story_id',
    pictureId: 'id',
  }),
  '/console/public-page/awards/:applicationId/hold-back': of(
    'grants.decision',
    { applicationId: 'application_id' },
    `outcome = 'accepted' AND released_at IS NOT NULL
     AND application_id NOT IN (SELECT u.application_id FROM engage.unlisted_award u)`,
  ),
  '/console/public-page/awards/:applicationId/list': of('engage.unlisted_award', {
    applicationId: 'application_id',
  }),

  // Forms.
  '/console/forms/:formId': of('forms.form', { formId: 'id' }),
  '/console/forms/:formId/versions/:formVersionId': of('forms.form_version', {
    formId: 'form_id',
    formVersionId: 'id',
  }),
  '/console/form-responses/:responseId': of(
    'forms.response',
    { responseId: 'id' },
    "status = 'submitted'",
  ),
  '/portal/forms/:formId': of(
    'forms.form_version v JOIN forms.form f ON f.id = v.form_id',
    { formId: 'f.id' },
    `v.status = 'published' AND f.respondents <> 'anonymous' AND f.archived_at IS NULL
     AND coalesce(f.opens_at, now()) <= now() AND coalesce(f.closes_at, 'infinity') > now()`,
  ),
  '/portal/form-responses/:responseId': {
    from: 'forms.response',
    ids: { responseId: 'id' },
    where: 'respondent_person_id IS NOT NULL',
    person: 'respondent_person_id',
  },

  // Impact.
  '/console/outcome-frameworks/:frameworkId': of('impact.framework', { frameworkId: 'id' }),
  '/console/indicator-results/:resultId': of('impact.result', { resultId: 'id' }),
  '/console/indicator-results/:resultId/evidence/:fileId': evidence(
    'impact.result_evidence',
    'resultId',
    'result_id',
  ),
  '/console/indicator-targets/:targetId': of('impact.target', { targetId: 'id' }),
  '/console/learning-notes/:noteId': of('impact.learning_note', { noteId: 'id' }),
  '/console/reported-figures/:figureId': of('impact.reported_figure', { figureId: 'id' }),
  '/console/reported-figures/:figureId/evidence/:fileId': evidence(
    'impact.reported_figure_evidence',
    'figureId',
    'figure_id',
  ),

  // Reporting.
  '/console/dashboards/:dashboardId': of('insight.dashboard', { dashboardId: 'id' }),
  '/console/reports/:reportId': of('insight.report_definition', { reportId: 'id' }),
  '/console/reports/:reportId/schedule': {
    from: 'insight.report_schedule',
    ids: { reportId: 'report_id' },
    membership: 'created_by',
  },
  '/console/report-runs/:runId': of('insight.report_run', { runId: 'id' }, "kind = 'warehouse'"),
  '/console/monitoring-report-runs/:runId': of(
    'insight.report_run',
    { runId: 'id' },
    "kind = 'monitoring'",
  ),
  '/console/publication-runs/:runId': of('insight.publication_run', { runId: 'id' }),
  '/console/publication-runs/:runId/download': of(
    'insight.publication_run',
    { runId: 'id' },
    'output_file_id IS NOT NULL',
  ),

  // Funding Map.
  '/console/funding-map/organisations/:organisationId': of('party.organisation', {
    organisationId: 'id',
  }),
  '/console/funding-map/organisations/:organisationId/matches/:matchId': of(
    'atlas.recipient_match',
    { organisationId: 'organisation_id', matchId: 'id' },
  ),
  '/console/funding-map/gaps/:gapId': of('atlas.gap', { gapId: 'id' }),
  '/console/funding-map/stages/:stageId': of('atlas.gap_stage', { stageId: 'id' }),
  '/console/funding-map/themes/:themeId': of('atlas.theme', { themeId: 'id' }),
  '/console/funding-map/views/:viewId': {
    from: 'atlas.saved_view',
    ids: { viewId: 'id' },
    membership: 'created_by',
  },

  // Bid Manager.
  '/console/bid-manager/funders/:funderId': of('finder.funder', { funderId: 'id' }),
  '/console/bid-manager/organisations/:organisationId': of('finder.funder', {
    organisationId: 'organisation_id',
  }),
  '/console/bid-manager/funders/:funderId/contacts/:contactId': of('finder.funder_contact', {
    funderId: 'funder_id',
    contactId: 'id',
  }),
  '/console/bid-manager/funds/:fundId': of('finder.fund', { fundId: 'id' }),
  '/console/bid-manager/answers/:answerId': of('finder.answer', { answerId: 'id' }),
  '/console/bid-manager/bids/:bidId': of('finder.bid', { bidId: 'id' }),
  '/console/bid-manager/bids/:bidId/sign-off/withdraw': {
    from: 'finder.bid_approval b JOIN app.approval_request r ON r.id = b.approval_request_id',
    ids: { bidId: 'b.bid_id' },
    membership: 'r.requested_by',
  },
  '/console/bid-manager/bids/:bidId/questions/:questionId': of('finder.bid_question', {
    bidId: 'bid_id',
    questionId: 'id',
  }),
  '/console/bid-manager/bids/:bidId/files/:fileId': of('finder.bid_file', {
    bidId: 'bid_id',
    fileId: 'id',
  }),
  '/console/bid-manager/bids/:bidId/reports/:reportId': of('finder.bid_report', {
    bidId: 'bid_id',
    reportId: 'id',
  }),
  '/console/bid-manager/stages/:stageId': of('finder.stage', { stageId: 'id' }),
  '/console/bid-manager/choices/:choiceId': of('finder.choice', { choiceId: 'id' }),
  '/console/bid-manager/fit-questions/:fitQuestionId': of('finder.fit_question', {
    fitQuestionId: 'id',
  }),

  // Integrations.
  '/console/api-clients/:clientId': of('connect.api_client', { clientId: 'id' }),
  '/console/api-clients/:clientId/secrets/:secretId': of('connect.api_client_secret', {
    clientId: 'client_id',
    secretId: 'id',
  }),
  '/console/agent-clients/:agentClientId': of('connect.agent_client', { agentClientId: 'id' }),
  '/console/agent-connections/:connectionId': of('connect.agent_connection', {
    connectionId: 'id',
  }),
  '/console/my-agent-connections/:connectionId': {
    from: 'connect.agent_connection',
    ids: { connectionId: 'id' },
    membership: 'membership_id',
  },
  '/console/my-agent-drafts/:draftId': {
    from: 'connect.agent_draft',
    ids: { draftId: 'id' },
    membership: 'membership_id',
  },
  '/console/webhooks/:webhookId': of('connect.webhook', { webhookId: 'id' }),
  '/console/webhooks/:webhookId/deliveries/:deliveryId': of('connect.webhook_delivery', {
    webhookId: 'webhook_id',
    deliveryId: 'id',
  }),

  // The platform.
  '/console/approvals/:requestId': of('app.approval_request', { requestId: 'id' }),
  '/console/approvals/:requestId/withdraw': {
    from: 'app.approval_request',
    ids: { requestId: 'id' },
    membership: 'requested_by',
  },
  '/console/audit-events/exports/:requestId': job('audit_log_export'),
  '/console/board-packs/:requestId': job('board_pack'),
  '/console/csv-exports/:requestId': job('view_csv_export'),
  '/console/files/:fileId': {
    from: 'app.job_request',
    ids: { fileId: 'output_file_id' },
    where: 'output_file_id IS NOT NULL',
    membership: 'requested_by',
  },
  '/console/files/:fileId/document': {
    from: 'app.job_request',
    ids: { fileId: 'output_file_id' },
    where: "output_file_id IS NOT NULL AND kind = 'subject_access'",
    membership: 'requested_by',
  },
  '/console/question-bank/:questionId': of('app.question_bank', { questionId: 'id' }),
  '/console/settings/embed-origins/:originId': of('app.embed_origin', { originId: 'id' }),
  '/console/sso/providers/:providerId': of('auth.sso_provider', { providerId: 'id' }),
  '/console/sso/providers/:providerId/domains/:domainId': of('auth.sso_domain', {
    providerId: 'provider_id',
    domainId: 'id',
  }),
  '/console/tasks/:taskId': of('app.task', { taskId: 'id' }),
  '/console/team/invitations/:invitationId': of('app.invitation', { invitationId: 'id' }),
  '/console/team/members/:membershipId': of(
    'app.membership',
    { membershipId: 'id' },
    "roles = ARRAY['analyst']",
  ),
  '/console/team/roles/:roleId': of('app.tenant_role', { roleId: 'id' }, "key LIKE 'custom\\_%'"),
  '/console/teams/:teamId': of('app.team', { teamId: 'id' }),
  '/console/teams/:teamId/members/:membershipId': of('app.team_member', {
    teamId: 'team_id',
    membershipId: 'membership_id',
  }),
  '/console/warehouse/feeds/:feedId': of('app.warehouse_feed', { feedId: 'id' }),
  '/console/warehouse/sources/:sourceId': of('app.warehouse_source', { sourceId: 'id' }),

  // The portal.
  '/portal/applications/:applicationId': {
    from: 'grants.application',
    ids: { applicationId: 'id' },
    where: "status = 'submitted'",
    person: 'applicant_person_id',
  },
  '/portal/applications/:applicationId/agreement': ofApplication('grants.agreement'),
  '/portal/applications/:applicationId/fellowship': ofApplication('grants.fellowship'),
  '/portal/applications/:applicationId/spend': {
    ...ofApplication('grants.budget_line'),
    ids: { applicationId: 'application_id', budgetLineId: 'id' },
  },
  '/portal/applications/:applicationId/monitoring': ofApplication('grants.monitoring_response'),
  '/portal/applications/:applicationId/monitoring-form': ofApplication(
    'grants.monitoring_response',
  ),
  '/portal/applications/:applicationId/figures': ofApplication('impact.reported_figure'),
  '/portal/applications/:applicationId/colleagues/:colleagueId': onApplication(
    'grants.application_colleague',
    'colleagueId',
  ),
  '/portal/applications/:applicationId/conversations/:conversationId': {
    from: 'grants.application_message',
    ids: { applicationId: 'application_id', conversationId: 'thread_id' },
    where: 'audience_person_id IS NULL',
    person: applicantOf('application_id'),
  },
  '/portal/applications/:applicationId/conversations/:conversationId/files/:fileId': {
    from: EMAILED,
    ids: { applicationId: 'l.application_id', conversationId: 'e.thread_id', fileId: 'f.file_id' },
    where: 'l.audience_person_id IS NULL AND f.file_id IS NOT NULL',
    person: applicantOf('l.application_id'),
  },
  '/portal/applications/:applicationId/fields/:fieldId': {
    from: "grants.application, (VALUES ('f_accounts')) AS field (name)",
    ids: { applicationId: 'id', fieldId: 'field.name' },
    // An applicant never sees a draft staff are filling in for them.
    where: "status = 'draft' AND submission_route = 'portal'",
    person: 'applicant_person_id',
  },
  '/portal/applications/:applicationId/fields/:fieldId/uploads/:uploadId': {
    from: `app.file_upload u JOIN app.file_upload_part p ON p.file_id = u.id
             JOIN grants.application a ON u.target = 'grants.application:' || a.id || ':f_accounts'`,
    ids: { applicationId: 'a.id', fieldId: "'f_accounts'", uploadId: 'u.id', partId: 'p.id' },
    membership: 'u.created_by',
  },
  '/portal/applications/:applicationId/figures/:figureId': onApplication(
    'impact.reported_figure',
    'figureId',
  ),
  '/portal/applications/:applicationId/figures/:figureId/evidence/:fileId': {
    from: 'impact.reported_figure f JOIN impact.reported_figure_evidence e ON e.figure_id = f.id',
    ids: { applicationId: 'f.application_id', figureId: 'f.id', fileId: 'e.file_id' },
    person: applicantOf('f.application_id'),
  },
  '/portal/applications/:applicationId/files/:fileId': {
    from: 'grants.application_file',
    ids: { applicationId: 'application_id', fileId: 'file_id' },
    person: applicantOf('application_id'),
  },
  '/portal/applications/:applicationId/progress-reports/:reportId': onApplication(
    'grants.progress_report',
    'reportId',
  ),
  '/portal/applications/:applicationId/referees': ofApplication('grants.named_referee'),
  '/portal/applications/:applicationId/referees/:refereeId': onApplication(
    'grants.named_referee',
    'refereeId',
  ),
  '/portal/applications/:applicationId/variation-requests/:requestId': onApplication(
    'grants.variation_request',
    'requestId',
  ),
  '/portal/organisations/:organisationId': {
    from: 'party.relationship',
    ids: { organisationId: 'object_id' },
    where: "type = 'contact_for' AND ends_on IS NULL",
    person: 'subject_id',
  },
  '/portal/rights-requests/:requestId': {
    from: 'privacy.rights_request',
    ids: { requestId: 'id' },
    membership: 'sent_by',
    where: 'sent_by IS NOT NULL',
  },
  '/portal/rights-requests/:requestId/files/:fileId': {
    from: 'privacy.request_file f JOIN privacy.rights_request r ON r.id = f.request_id',
    ids: { requestId: 'f.request_id', fileId: 'f.file_id' },
    membership: 'r.sent_by',
  },
  '/portal/rounds/:roundId': of(
    'grants.round r JOIN grants.programme p ON p.id = r.programme_id',
    { roundId: 'r.id' },
    "p.status = 'open' AND r.opens_at <= now() AND r.closes_at > now()",
  ),
};

/** What a body or a query calls an id that a path does not, by the name a path has for it. */
export const alsoCalled: Readonly<Record<string, string>> = {
  theme: 'themeId',
  topic: 'topicId',
  ownFunderId: 'funder',
  openFunderId: 'funder',
  organisation: 'organisationId',
  hostOrganisationId: 'organisationId',
  person: 'personId',
  applicantPersonId: 'personId',
  contactPersonId: 'personId',
  attendeePersonId: 'personId',
  payee: 'partyId',
  file: 'fileId',
  payer: 'partyId',
  party: 'partyId',
  donor: 'partyId',
  supporter: 'supporterId',
  use: 'awardId',
  contactId: 'partyId',
  campaign: 'campaignId',
  promise: 'promiseId',
  legacy: 'legacyId',
  ask: 'askId',
  project: 'projectId',
  grantee: 'granteeId',
  supplierId: 'partyId',
  givenById: 'membershipId',
  payerPartyId: 'partyId',
  grant: 'submissionId',
  grantId: 'submissionId',
  sourceId: 'submissionId',
  subjectPartyId: 'partyId',
  loserId: 'partyId',
  by: 'membershipId',
  byMembershipId: 'membershipId',
  assigneeMembershipId: 'membershipId',
  ownerId: 'membershipId',
  assigneeId: 'membershipId',
  assignedTo: 'membershipId',
  mention: 'membershipId',
  officer: 'membershipId',
  add: 'labelId',
  remove: 'labelId',
  entityId: 'submissionId',
  subjectId: 'submissionId',
  sponsorId: 'membershipId',
  budgetHolderId: 'membershipId',
  member: 'membershipId',
  reviewer: 'membershipId',
  goingId: 'membershipId',
  memberId: 'membershipId',
  toMemberId: 'membershipId',
  intakeTeamId: 'teamId',
  referrerOrganisationId: 'organisationId',
  programme: 'programmeId',
  submission: 'submissionId',
  application: 'submissionId',
  stage: 'stageId',
  interestRoundId: 'roundId',
  parentId: 'boardId',
  board: 'boardId',
  owner: 'membershipId',
  boardDecisionId: 'decisionId',
  processingActivityId: 'activityId',
  registrationFormId: 'formId',
  donorId: 'organisationId',
  fund: 'fundId',
  fromFundId: 'fundId',
  incomeFundId: 'fundId',
  source: 'paymentSourceId',
  payout: 'depositId',
  payment: 'giftPaymentId',
  period: 'periodId',
  fromPeriodId: 'periodId',
  toPeriodId: 'periodId',
  volunteer: 'volunteerId',
  role: 'roleId',
  applicationFormId: 'formId',
  leadId: 'membershipId',
  requirement: 'requirementId',
  vacancy: 'vacancyId',
  receiptsSeen: 'claimItemId',
  grade: 'gradeId',
  interest: 'interestId',
};

/** Records a body or a query names, where a path's would not do or there is none. */
export const named: Readonly<Record<string, Place>> = {
  // Someone a grant can be given to, whom no route in the walk suspends or removes.
  membershipId: of(
    'app.membership',
    { membershipId: 'id' },
    "roles @> ARRAY['programme_manager'] AND status = 'active'",
  ),
  // One just uploaded: a file is kept with one record only, so not one in use.
  fileId: of(
    'app.file',
    { fileId: 'id' },
    "scan_state = 'clean' AND linked_at IS NULL AND NOT job_output",
  ),
  optionId: of('grants.vote_option', { optionId: 'id' }),
  giftPaymentId: of('fundraising.payment', { giftPaymentId: 'id' }),
  // Somebody an applicant named, whom staff ask for a reference.
  namedRefereeId: of('grants.named_referee', { namedRefereeId: 'id' }),
  candidateRefereeId: of('people.named_referee', { candidateRefereeId: 'id' }),
  connection: of('passport.funder_connection', { connection: 'id' }),
  indicatorId: of('impact.indicator', { indicatorId: 'id' }),
  outcomeId: of('impact.outcome', { outcomeId: 'id' }),
  budgetLineId: of('grants.budget_line', { budgetLineId: 'id' }),
  criterionId: of('grants.rubric_criterion', { criterionId: 'id' }),
  templateVersionId: of('grants.email_template_version', { templateVersionId: 'id' }),
  survivorId: { from: 'party.organisation', ids: { survivorId: 'id' }, last: true },
  otherPartyId: { from: 'party.organisation', ids: { otherPartyId: 'id' }, last: true },
  toFundId: { from: 'funds.fund', ids: { toFundId: 'id' }, last: true },
  // A body names a charge's rule. Only a path names a rule for delegating.
  ruleId: of('funds.charge_rule', { ruleId: 'id' }),
  leftOut: of('funds.entry', { leftOut: 'id' }),
  itemId: of('assure.checklist_response_file', { itemId: 'item_id' }),
  requirementId: of('volunteers.requirement', { requirementId: 'id' }),
  reasonId: of('volunteers.list_item', { reasonId: 'id' }, "list = 'leaving_reason'"),
  bookingId: of('volunteers.booking', { bookingId: 'id' }),
  claimItemId: of('volunteers.expense_item', { claimItemId: 'id' }),
  jobContractId: of('people.list_item', { jobContractId: 'id' }, "list = 'contract'"),
  jobDocumentId: of('people.list_item', { jobDocumentId: 'id' }, "list = 'document'"),
  jobReasonId: of('people.list_item', { jobReasonId: 'id' }, "list = 'reason'"),
  jobStageId: of('people.stage', { jobStageId: 'id' }, "kind = 'interview'"),
  heardId: of('people.list_item', { heardId: 'id' }, "list = 'heard'"),
  gradeId: of('membership.grade', { gradeId: 'id' }, 'open AND archived_at IS NULL'),
  contactId: of('membership.contact', { contactId: 'person_id' }),
  chargeId: of('membership.charge', { chargeId: 'id' }, "status = 'open'"),
  goalId: of('membership.goal', { goalId: 'id' }),
  methodId: of('membership.list_item', { methodId: 'id' }, "list = 'payment_method'"),
  interestId: of('membership.list_item', { interestId: 'id' }, "list = 'interest'"),
  formResponseId: of('forms.response', { formResponseId: 'id' }),
  correctsId: of('cases.contact', { correctsId: 'id' }),
  // A funder in open grants data, which every workspace on the install shares.
  funder: of('atlas.setting', { funder: 'own_funder_id' }, 'own_funder_id IS NOT NULL'),
  topicId: of('finder.choice', { topicId: 'id' }, "list = 'answer_topic'"),
  headingId: of('finder.choice', { headingId: 'id' }, "list = 'budget_heading'"),
  resultReasonId: of('finder.choice', { resultReasonId: 'id' }, "list = 'result_reason'"),
  fromVersionId: of('finder.answer_version', { fromVersionId: 'id' }),
  bidQuestionId: of('finder.bid_question', { bidQuestionId: 'id' }),
  bidStageId: of('finder.stage', { bidStageId: 'id' }, "kind = 'sent'"),
  bidFundId: of('finder.fund', { bidFundId: 'id' }),
  bankQuestion: of('app.question_bank', { bankQuestion: 'id' }),
  importSourceId: of('app.import_source', { importSourceId: 'id' }),
  draft: of('app.portal_css', { draft: 'draft_id' }),
};

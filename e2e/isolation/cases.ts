// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One case for every console and portal route: the request that names the
// first funder's records, as someone who must not reach them would send it.
// Each case is one of three kinds.
//
//   record  The path names a record, and so does the body or query where it
//           has one. Another funder's, another applicant's or another
//           reviewer's call must find nothing: 404, never data.
//   list    The route reads or writes the caller's own funder or person, and
//           the request can still name the first funder's ids. The answer
//           may be empty, or 404, but must hold nothing of theirs.
//   own     Nothing in the request can name a record, and the route changes
//           only what belongs to the caller. It is not called: calling it as
//           the second funder would change the second funder.
//
// A route with no case fails the walk, so a new route cannot go in unchecked.

import { budgetForm } from '../../apps/console/e2e/forms-builder-table-file-steps.ts';
import { accountsPdf } from '../fixtures/files.ts';
import type { Call } from '../support/api.ts';

/** The ids of the first funder's records that the walk names, found by the steps before. */
export type Fixture = {
  programmeId: string;
  roundId: string;
  formVersionId: string;
  intakeStageId: string;
  reviewStageId: string;
  /** Applicant one's application, which is also the submission staff see. */
  applicationId: string;
  /** The accounts file attached to it, and the question it answers. */
  fileId: string;
  fieldId: string;
  /** Applicant one's organisation and the person who is its contact. */
  organisationId: string;
  personId: string;
  /** Reviewer one's membership, assignment and a criterion they score. */
  reviewerMembershipId: string;
  assignmentId: string;
  criterionId: string;
  /** A pending invitation. */
  invitationId: string;
  /** A system the funder brings data from, and a matching saved for its files. */
  importSourceId: string;
  importMatchingId: string;
  /** A website the funder lets show its forms. */
  embedOriginId: string;
};

export interface Named extends Call {
  /** Values for the path's `:name` segments. */
  params?: Record<string, string>;
}

export type Case =
  { kind: 'record' | 'list'; call: (f: Fixture) => Named } | { kind: 'own'; why: string };

const record = (call: (f: Fixture) => Named): Case => ({ kind: 'record', call });
const list = (call: (f: Fixture) => Named): Case => ({ kind: 'list', call });
const own = (why: string): Case => ({ kind: 'own', why });

/** A vote's own route, named by an id the first funder has. */
const oneVote = (f: Fixture): Named => ({ params: { voteId: f.applicationId } });
const VOTE = {
  title: 'Reach',
  kind: 'one',
  opensAt: '2027-01-01T09:00',
  closesAt: '2027-02-01T17:00',
};

const OWN_FUNDER = 'Acts only on the caller’s own funder.';
const OWN_PERSON = 'Acts only on the caller’s own person.';

const money = (pounds: number) => ({ amountMinor: pounds * 100, currency: 'GBP' });
const programme = { title: 'Probe', summary: 'Probe.', description: '', status: 'draft' };
const round = {
  title: 'Probe',
  opensAt: '2030-01-01T09:00',
  closesAt: '2030-02-01T09:00',
  budget: money(10_000),
  awardMinimum: money(100),
  awardMaximum: money(1000),
  latePolicy: 'refuse',
};
const template = { subject: 'Probe', body: 'Probe.' };
const organisation = {
  name: 'Probe',
  legalForm: 'registered_charity',
  identifiers: [],
  registeredAddress: { line1: '1 Probe Road', town: 'Probe', postcode: 'EA1 2ST' },
};
export const matching = {
  name: 'Probe',
  sourceId: null,
  kind: 'applications',
  columns: [{ field: 'reference', heading: 'Probe' }],
  choices: [],
  dates: 'day_first',
};
const score = (f: Fixture) => [{ criterionId: f.criterionId, score: 1, comment: '' }];

// What a case holds, for Case Management's routes.
const aCase = (f: Fixture): Named => ({ params: { caseId: f.applicationId } });
const caseReferral = {
  priority: 'normal',
  source: 'self',
  reason: 'Probe.',
  referrer: '',
  referrerContact: '',
};
const caseClient = {
  givenName: 'Probe',
  familyName: '',
  knownAs: '',
  pronouns: '',
  bornOn: null,
  email: '',
  emailReminders: false,
  phone: '',
  address: '',
  language: '',
  contactAdvice: '',
  emergencyContact: '',
};
const caseGoal = { title: 'Probe', detail: '', state: 'active', dueOn: null };
const caseAction = {
  title: 'Probe',
  doneBy: 'client',
  memberId: null,
  otherName: '',
  dueOn: null,
  doneOn: null,
};
const caseAppointment = (f: Fixture) => ({
  kind: 'first',
  startsAt: '2030-01-07T09:00:00.000Z',
  minutes: 60,
  place: '',
  memberId: f.reviewerMembershipId,
  note: '',
  state: 'booked',
});
const caseFlag = { kind: 'access', level: 'note', detail: 'Probe.', reviewOn: null };
const caseService = {
  name: 'Probe',
  description: '',
  opensTo: 'everyone',
  intakeTeamId: null,
  waitDays: 28,
  contactDays: 28,
  reviewDays: 90,
  keepMonths: 72,
  reminderDays: null,
  frameworkId: null,
  formId: null,
  formFields: {
    givenName: null,
    familyName: null,
    email: null,
    phone: null,
    reason: null,
    referrer: null,
  },
  inUse: true,
};

export const cases: Record<string, Case> = {
  // Programmes, rounds, stages and forms.
  'POST /console/programmes': own(OWN_FUNDER),
  'GET /console/programmes': list(() => ({})),
  'GET /console/programmes/:programmeId': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'GET /console/programmes/:programmeId/dashboard': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'PUT /console/programmes/:programmeId': record((f) => ({
    params: { programmeId: f.programmeId },
    json: programme,
  })),
  'GET /console/programmes/:programmeId/history': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'GET /console/programmes/:programmeId/rounds': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'POST /console/programmes/:programmeId/rounds': record((f) => ({
    params: { programmeId: f.programmeId },
    json: round,
  })),
  'GET /console/programmes/:programmeId/email-templates': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'PUT /console/programmes/:programmeId/email-templates': record((f) => ({
    params: { programmeId: f.programmeId },
    json: { accepted: template, waitlisted: template, declined: template },
  })),
  'GET /console/rounds/:roundId': record((f) => ({ params: { roundId: f.roundId } })),
  'GET /console/rounds/:roundId/flow': record((f) => ({ params: { roundId: f.roundId } })),
  'PUT /console/rounds/:roundId/flow': record((f) => ({
    params: { roundId: f.roundId },
    json: { flow: null },
  })),
  'GET /console/rounds/:roundId/flow-options': record((f) => ({ params: { roundId: f.roundId } })),
  'GET /console/programmes/:programmeId/fields': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'PUT /console/programmes/:programmeId/fields': record((f) => ({
    params: { programmeId: f.programmeId },
    json: { values: {} },
  })),
  'GET /console/grant-form-fields': list(() => ({})),
  'GET /console/grant-overview': list(() => ({})),
  'GET /console/grant-years': list(() => ({})),
  'PUT /console/rounds/:roundId': record((f) => ({ params: { roundId: f.roundId }, json: round })),
  'GET /console/rounds/:roundId/dashboard': record((f) => ({ params: { roundId: f.roundId } })),
  'GET /console/programmes/:programmeId/case': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'PUT /console/programmes/:programmeId/case': record((f) => ({
    params: { programmeId: f.programmeId },
    json: {
      activity: 'grant_making',
      need: 'Probe.',
      strategicFit: '',
      outcomes: '',
      indicators: '',
      risks: '',
      sponsorId: null,
      budgetHolderId: null,
      budgetMinor: null,
      boardDecisionId: null,
    },
  })),
  'POST /console/programmes/:programmeId/case/submit': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'POST /console/programmes/:programmeId/case/withdraw': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'POST /console/programmes/:programmeId/case/approve': record((f) => ({
    params: { programmeId: f.programmeId },
  })),
  'POST /console/programmes/:programmeId/case/reject': record((f) => ({
    params: { programmeId: f.programmeId },
    json: { reasonCode: 'other' },
  })),
  'GET /console/programme-case-choices': list(() => ({})),
  'GET /console/rounds/:roundId/entry': record((f) => ({ params: { roundId: f.roundId } })),
  'PUT /console/rounds/:roundId/entry': record((f) => ({
    params: { roundId: f.roundId },
    json: { access: 'open', interestRoundId: null, reapplyAfterMonths: null },
  })),
  'POST /console/rounds/:roundId/invitations': record((f) => ({
    params: { roundId: f.roundId },
    json: { organisationId: f.organisationId },
  })),
  'POST /console/rounds/:roundId/invitations/:invitationId/revoke': record((f) => ({
    params: { roundId: f.roundId, invitationId: f.roundId },
  })),
  'GET /console/submissions/:submissionId/entry-links': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/rounds/:roundId/history': record((f) => ({ params: { roundId: f.roundId } })),
  'GET /console/rounds/:roundId/stages': record((f) => ({ params: { roundId: f.roundId } })),
  'PUT /console/rounds/:roundId/stages': record((f) => ({
    params: { roundId: f.roundId },
    json: { stages: [{ name: 'Intake' }] },
  })),
  'PUT /console/stages/:stageId/rubric': record((f) => ({
    params: { stageId: f.reviewStageId },
    json: { criteria: [{ label: 'Probe', weight: 1 }] },
  })),
  'GET /console/rubrics': list(() => ({})),
  'PUT /console/stages/:stageId/adjusted-scores': record((f) => ({
    params: { stageId: f.reviewStageId },
    json: { on: false },
  })),
  'GET /console/review-kinds': list(() => ({})),
  'PUT /console/review-kinds': own(OWN_FUNDER),
  'GET /console/rounds/:roundId/form-versions': record((f) => ({ params: { roundId: f.roundId } })),
  'POST /console/rounds/:roundId/form-versions': record((f) => ({
    params: { roundId: f.roundId },
  })),
  'GET /console/form-versions/:formVersionId': record((f) => ({
    params: { formVersionId: f.formVersionId },
  })),
  'PUT /console/form-versions/:formVersionId/definition': record((f) => ({
    params: { formVersionId: f.formVersionId },
    json: { definition: budgetForm },
  })),
  'POST /console/form-versions/:formVersionId/publish': record((f) => ({
    params: { formVersionId: f.formVersionId },
  })),
  'DELETE /console/form-versions/:formVersionId': record((f) => ({
    params: { formVersionId: f.formVersionId },
  })),

  // The applicant's own routes.
  'GET /portal/rounds': list(() => ({})),
  'GET /portal/rounds/:roundId': record((f) => ({ params: { roundId: f.roundId } })),
  'POST /portal/rounds/:roundId/applications': record((f) => ({
    params: { roundId: f.roundId },
    json: { organisationId: f.organisationId },
  })),
  'GET /portal/applications': list(() => ({})),
  'GET /portal/applications/:applicationId': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'PUT /portal/applications/:applicationId/answers': record((f) => ({
    params: { applicationId: f.applicationId },
    json: { basedOn: 1, answers: {} },
  })),
  'POST /portal/applications/:applicationId/eligibility-check': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'POST /portal/applications/:applicationId/submit': record((f) => ({
    params: { applicationId: f.applicationId },
    json: { basedOn: 1 },
  })),
  'POST /portal/applications/:applicationId/withdraw': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'GET /portal/applications/:applicationId/countries': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'PUT /portal/applications/:applicationId/countries': record((f) => ({
    params: { applicationId: f.applicationId },
    json: { work: ['GB'], benefit: [] },
  })),
  'GET /portal/applications/:applicationId/files': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'POST /portal/applications/:applicationId/fields/:fieldId/files': record((f) => ({
    params: { applicationId: f.applicationId, fieldId: f.fieldId },
    file: { name: 'probe.pdf', bytes: accountsPdf() },
  })),
  'POST /portal/applications/:applicationId/fields/:fieldId/uploads': record((f) => ({
    params: { applicationId: f.applicationId, fieldId: f.fieldId },
    json: { name: 'probe.pdf', bytes: 11_000_000 },
  })),
  'POST /portal/applications/:applicationId/fields/:fieldId/uploads/:uploadId/parts/:partId/files':
    record((f) => ({
      params: {
        applicationId: f.applicationId,
        fieldId: f.fieldId,
        uploadId: f.fileId,
        partId: f.fileId,
      },
      file: { name: 'probe.pdf', bytes: accountsPdf() },
    })),
  'POST /portal/applications/:applicationId/fields/:fieldId/uploads/:uploadId/finish': record(
    (f) => ({
      params: { applicationId: f.applicationId, fieldId: f.fieldId, uploadId: f.fileId },
    }),
  ),
  'GET /portal/applications/:applicationId/fields/:fieldId/uploads/:uploadId': record((f) => ({
    params: { applicationId: f.applicationId, fieldId: f.fieldId, uploadId: f.fileId },
  })),
  'DELETE /portal/applications/:applicationId/fields/:fieldId/uploads/:uploadId': record((f) => ({
    params: { applicationId: f.applicationId, fieldId: f.fieldId, uploadId: f.fileId },
  })),
  'POST /portal/applications/:applicationId/fields/:fieldId/uploads/:uploadId/attach': record(
    (f) => ({
      params: { applicationId: f.applicationId, fieldId: f.fieldId, uploadId: f.fileId },
    }),
  ),
  'GET /portal/applications/:applicationId/files/:fileId': record((f) => ({
    params: { applicationId: f.applicationId, fileId: f.fileId },
  })),
  'DELETE /portal/applications/:applicationId/files/:fileId': record((f) => ({
    params: { applicationId: f.applicationId, fileId: f.fileId },
  })),
  'GET /portal/profile': own(OWN_PERSON),
  'PUT /portal/profile': own(OWN_PERSON),
  'POST /portal/profile/consents': own(OWN_PERSON),
  'GET /portal/organisations': list(() => ({})),
  'POST /portal/organisations': own(OWN_PERSON),
  'GET /portal/organisations/:organisationId': record((f) => ({
    params: { organisationId: f.organisationId },
  })),
  'PUT /portal/organisations/:organisationId': record((f) => ({
    params: { organisationId: f.organisationId },
    json: organisation,
  })),
  'GET /portal/organisations/:organisationId/change-request': record((f) => ({
    params: { organisationId: f.organisationId },
  })),
  'POST /portal/organisations/:organisationId/change-request': record((f) => ({
    params: { organisationId: f.organisationId },
    json: {
      name: organisation.name,
      legalForm: organisation.legalForm,
      registeredAddress: organisation.registeredAddress,
    },
  })),
  'DELETE /portal/organisations/:organisationId/change-request': record((f) => ({
    params: { organisationId: f.organisationId },
  })),

  // Triage.
  'GET /console/grants': list((f) => ({ query: { programme: f.programmeId } })),
  'GET /console/commitments/month': list((f) => ({
    query: { month: '2027-04', programme: f.programmeId },
  })),
  'GET /console/submissions': list((f) => ({ query: { roundId: f.roundId } })),
  'GET /console/submissions/:submissionId/risks': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/risks': record((f) => ({
    params: { submissionId: f.applicationId },
    json: {
      category: 'delivery',
      title: 'Probe',
      review: { likelihood: 1, impact: 1, status: 'open' },
    },
  })),
  'PUT /console/submissions/:submissionId/risks/:riskId': record((f) => ({
    params: { submissionId: f.applicationId, riskId: f.applicationId },
    json: { category: 'delivery', title: 'Probe' },
  })),
  'POST /console/submissions/:submissionId/risks/:riskId/reviews': record((f) => ({
    params: { submissionId: f.applicationId, riskId: f.applicationId },
    json: { likelihood: 1, impact: 1, status: 'open' },
  })),
  'GET /console/risks': list((f) => ({ query: { organisation: f.organisationId, status: 'all' } })),
  'GET /console/audit-samples': list(() => ({})),
  'POST /console/audit-samples/pool': list((f) => ({ json: { programmeId: f.programmeId } })),
  'POST /console/audit-samples': own('Draws only from the grants the caller’s own funder made.'),
  'GET /console/audit-samples/:sampleId': record((f) => ({
    params: { sampleId: f.applicationId },
  })),
  'PUT /console/audit-samples/:sampleId/grants/:submissionId': record((f) => ({
    params: { sampleId: f.applicationId, submissionId: f.applicationId },
    json: { outcome: 'no_issues' },
  })),
  'GET /console/submissions/:submissionId/audits': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/submissions/:submissionId/partners': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/partners': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { role: 'adviser', organisationId: f.organisationId },
  })),
  'PUT /console/submissions/:submissionId/partners/:partnerId': record((f) => ({
    params: { submissionId: f.applicationId, partnerId: f.applicationId },
    json: { role: 'adviser' },
  })),
  'DELETE /console/submissions/:submissionId/partners/:partnerId': record((f) => ({
    params: { submissionId: f.applicationId, partnerId: f.applicationId },
  })),
  'GET /console/partnerships': list((f) => ({ query: { organisation: f.organisationId } })),
  'GET /console/fellowships': list((f) => ({ query: { programme: f.programmeId } })),
  'GET /console/submissions/:submissionId/fellowship': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'PUT /console/submissions/:submissionId/fellowship': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { startsOn: '2027-01-01', endsOn: '2028-01-01' },
  })),
  'POST /console/submissions/:submissionId/fellowship/people': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { personId: f.personId, role: 'mentor' },
  })),
  'PUT /console/submissions/:submissionId/fellowship/people/:fellowshipPersonId': record((f) => ({
    params: { submissionId: f.applicationId, fellowshipPersonId: f.applicationId },
    json: { role: 'mentor', startsOn: '2027-01-01', endsOn: null },
  })),
  'DELETE /console/submissions/:submissionId/fellowship/people/:fellowshipPersonId': record(
    (f) => ({
      params: { submissionId: f.applicationId, fellowshipPersonId: f.applicationId },
    }),
  ),
  'POST /console/submissions/:submissionId/fellowship/reviews': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { reviews: [{ title: 'First review', dueOn: '2027-06-01' }] },
  })),
  'POST /console/submissions/:submissionId/fellowship/reviews/:fellowshipReviewId/outcome': record(
    (f) => ({
      params: { submissionId: f.applicationId, fellowshipReviewId: f.applicationId },
      json: { heldOn: '2026-06-01', outcome: 'on_track' },
    }),
  ),
  'DELETE /console/submissions/:submissionId/fellowship/reviews/:fellowshipReviewId': record(
    (f) => ({
      params: { submissionId: f.applicationId, fellowshipReviewId: f.applicationId },
    }),
  ),
  'POST /console/submissions/:submissionId/fellowship/changes': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { kind: 'extension', reason: 'more_time', endsOn: '2029-01-01' },
  })),
  'POST /console/submissions/:submissionId/fellowship/stipend': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { totalMinor: 100, firstOn: '2027-01-01', everyMonths: 3 },
  })),
  'GET /console/votes': list((f) => ({ query: { programme: f.programmeId } })),
  'POST /console/rounds/:roundId/votes': record((f) => ({
    params: { roundId: f.roundId },
    json: VOTE,
  })),
  'GET /console/votes/:voteId': record(oneVote),
  'PUT /console/votes/:voteId': record((f) => ({ ...oneVote(f), json: VOTE })),
  'POST /console/votes/:voteId/move': record((f) => ({ ...oneVote(f), json: { to: 'set' } })),
  'GET /console/votes/:voteId/history': list(oneVote),
  'GET /console/votes/:voteId/candidates': record(oneVote),
  'POST /console/votes/:voteId/options': record((f) => ({
    ...oneVote(f),
    json: { submissionId: f.applicationId, title: 'Reach' },
  })),
  'PUT /console/votes/:voteId/options': record((f) => ({
    ...oneVote(f),
    json: { optionIds: [f.applicationId] },
  })),
  'PUT /console/votes/:voteId/options/:voteOptionId': record((f) => ({
    params: { voteId: f.applicationId, voteOptionId: f.applicationId },
    json: { title: 'Reach' },
  })),
  'DELETE /console/votes/:voteId/options/:voteOptionId': record((f) => ({
    params: { voteId: f.applicationId, voteOptionId: f.applicationId },
  })),
  'GET /console/votes/:voteId/voters': record(oneVote),
  'POST /console/votes/:voteId/voters': record((f) => ({
    ...oneVote(f),
    json: { voters: [{ email: 'reach@example.org' }] },
  })),
  'POST /console/votes/:voteId/codes': record((f) => ({ ...oneVote(f), json: { codes: 1 } })),
  'DELETE /console/votes/:voteId/voters/:voterId': record((f) => ({
    params: { voteId: f.applicationId, voterId: f.applicationId },
  })),
  'POST /console/votes/:voteId/links': record((f) => ({ ...oneVote(f), json: { to: 'waiting' } })),
  'POST /console/votes/:voteId/count': record(oneVote),
  'PUT /console/votes/:voteId/outcome': record((f) => ({
    ...oneVote(f),
    json: { options: [{ optionId: f.applicationId, goesForward: true }] },
  })),
  'POST /console/votes/:voteId/publish': record(oneVote),
  'GET /console/documents': record((f) => ({ query: { submission: f.applicationId } })),
  'POST /console/documents/links': record((f) => ({
    json: {
      record: { submission: f.applicationId },
      url: 'https://files.example.org/probe',
      label: 'Probe',
    },
  })),
  'DELETE /console/documents/links/:linkId': record((f) => ({
    params: { linkId: f.applicationId },
  })),
  'GET /console/documents/files/:documentId': record((f) => ({
    params: { documentId: f.fileId },
  })),
  'GET /console/document-hosts': list(() => ({})),
  'PUT /console/document-hosts': own(OWN_FUNDER),
  'GET /console/historic-imports': list(() => ({})),
  'POST /console/historic-imports': own(OWN_FUNDER),
  'POST /console/historic-imports/:importId/rows': record((f) => ({
    params: { importId: f.programmeId },
    json: {
      rows: [
        {
          row: 1,
          fileName: 'probe.pdf',
          reference: f.applicationId,
          label: null,
          documentOn: null,
        },
      ],
    },
  })),
  'GET /console/historic-imports/:importId/rows': record((f) => ({
    params: { importId: f.programmeId },
  })),
  'GET /console/history-imports': list(() => ({})),
  'POST /console/history-imports': own(OWN_FUNDER),
  'GET /console/history-imports/:importId': record((f) => ({
    params: { importId: f.programmeId },
  })),
  'PUT /console/history-imports/:importId/mapping': record((f) => ({
    params: { importId: f.programmeId },
    json: {
      mapping: {
        kind: 'payments',
        columns: { reference: 'P', application: 'A', paidOn: 'D', amount: 'M', currency: null },
        dates: 'day_first',
      },
      rowCount: 1,
    },
  })),
  'POST /console/history-imports/:importId/check': record((f) => ({
    params: { importId: f.programmeId },
    json: { headings: ['P'], rows: [{ row: 1, cells: ['PROBE-1'] }] },
  })),
  'POST /console/history-imports/:importId/load': record((f) => ({
    params: { importId: f.programmeId },
    json: { headings: ['P'], rows: [{ row: 1, cells: ['PROBE-1'] }] },
  })),
  'GET /console/history-imports/:importId/rows': record((f) => ({
    params: { importId: f.programmeId },
  })),
  'GET /console/submissions/:submissionId/history-payments': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'POST /console/historic-files/:documentId': record((f) => ({
    params: { documentId: f.fileId },
    file: { name: 'probe.pdf', bytes: accountsPdf() },
  })),
  'POST /console/historic-files/:documentId/uploads': record((f) => ({
    params: { documentId: f.fileId },
    json: { name: 'probe.pdf', bytes: 11_000_000 },
  })),
  'POST /console/historic-files/:documentId/uploads/:uploadId/parts/:partId/files': record((f) => ({
    params: { documentId: f.fileId, uploadId: f.fileId, partId: f.fileId },
    file: { name: 'probe.pdf', bytes: accountsPdf() },
  })),
  'POST /console/historic-files/:documentId/uploads/:uploadId/finish': record((f) => ({
    params: { documentId: f.fileId, uploadId: f.fileId },
  })),
  'GET /console/historic-files/:documentId/uploads/:uploadId': record((f) => ({
    params: { documentId: f.fileId, uploadId: f.fileId },
  })),
  'DELETE /console/historic-files/:documentId/uploads/:uploadId': record((f) => ({
    params: { documentId: f.fileId, uploadId: f.fileId },
  })),
  'POST /console/historic-files/:documentId/uploads/:uploadId/attach': record((f) => ({
    params: { documentId: f.fileId, uploadId: f.fileId },
  })),
  'GET /console/organisation-change-requests': list((f) => ({
    query: { organisation: f.organisationId, state: 'all' },
  })),
  'GET /console/organisation-change-requests/:requestId': record((f) => ({
    params: { requestId: f.organisationId },
  })),
  'POST /console/organisation-change-requests/:requestId/approve': record((f) => ({
    params: { requestId: f.organisationId },
  })),
  'POST /console/organisation-change-requests/:requestId/decline': record((f) => ({
    params: { requestId: f.organisationId },
    json: { reason: 'Probe' },
  })),
  'GET /console/submissions/:submissionId': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/submissions/:submissionId/files': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/submissions/:submissionId/files/:fileId': record((f) => ({
    params: { submissionId: f.applicationId, fileId: f.fileId },
  })),
  'POST /console/stages/:stageId/submissions': record((f) => ({
    params: { stageId: f.reviewStageId },
    json: { submissionIds: [f.applicationId] },
  })),

  // Assessment.
  'GET /console/rounds/:roundId/reviewers': record((f) => ({ params: { roundId: f.roundId } })),
  'GET /console/rounds/:roundId/reviewer-candidates': record((f) => ({
    params: { roundId: f.roundId },
  })),
  'POST /console/rounds/:roundId/reviewers': record((f) => ({
    params: { roundId: f.roundId },
    json: { membershipIds: [f.reviewerMembershipId] },
  })),
  'DELETE /console/rounds/:roundId/reviewers/:membershipId': record((f) => ({
    params: { roundId: f.roundId, membershipId: f.reviewerMembershipId },
  })),
  'POST /console/stages/:stageId/assignments': record((f) => ({
    params: { stageId: f.reviewStageId },
    json: { submissionIds: [f.applicationId], membershipIds: [f.reviewerMembershipId] },
  })),
  'POST /console/stages/:stageId/assignments/automatic': record((f) => ({
    params: { stageId: f.reviewStageId },
    json: { submissionIds: [f.applicationId], reviewersPerSubmission: 1 },
  })),
  'GET /console/submissions/:submissionId/assignments': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'DELETE /console/assignments/:assignmentId': record((f) => ({
    params: { assignmentId: f.assignmentId },
  })),
  'GET /console/submissions/:submissionId/scores': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/rounds/:roundId/score-spread': record((f) => ({ params: { roundId: f.roundId } })),
  'GET /console/rounds/:roundId/score-patterns': record((f) => ({
    params: { roundId: f.roundId },
  })),
  'GET /console/reviews': list(() => ({})),
  'GET /console/reviews/:assignmentId': record((f) => ({
    params: { assignmentId: f.assignmentId },
  })),
  'POST /console/reviews/:assignmentId/conflict': record((f) => ({
    params: { assignmentId: f.assignmentId },
  })),
  'PUT /console/reviews/:assignmentId/scores': record((f) => ({
    params: { assignmentId: f.assignmentId },
    json: { scores: score(f) },
  })),
  'POST /console/reviews/:assignmentId/submit': record((f) => ({
    params: { assignmentId: f.assignmentId },
    json: { scores: score(f) },
  })),

  // Decisions.
  'GET /console/rounds/:roundId/decisions': record((f) => ({ params: { roundId: f.roundId } })),
  'PUT /console/submissions/:submissionId/decision': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { outcome: 'declined' },
  })),
  'POST /console/rounds/:roundId/decisions': record((f) => ({
    params: { roundId: f.roundId },
    json: { decisions: [{ submissionId: f.applicationId, decision: { outcome: 'declined' } }] },
  })),
  'GET /console/submissions/:submissionId/decision/email': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/submissions/:submissionId/countries': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'PUT /console/submissions/:submissionId/countries': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { work: ['GB'], benefit: [] },
  })),
  'POST /console/rounds/:roundId/decisions/release': record((f) => ({
    params: { roundId: f.roundId },
    json: { release: 'chosen', submissionIds: [f.applicationId] },
  })),
  'POST /console/rounds/:roundId/decision-emails/send': record((f) => ({
    params: { roundId: f.roundId },
  })),

  // After the award: agreement, conditions, variations and closeout.
  'GET /console/submissions/:submissionId/award': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'PUT /console/submissions/:submissionId/agreement': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { terms: 'Probe.' },
  })),
  'POST /console/submissions/:submissionId/agreement/offer': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/agreement/take-back': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'PUT /console/submissions/:submissionId/conditions': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { conditions: [] },
  })),
  'POST /console/submissions/:submissionId/conditions/:conditionId/decide': record((f) => ({
    params: { submissionId: f.applicationId, conditionId: f.applicationId },
    json: { outcome: 'met' },
  })),
  'POST /console/submissions/:submissionId/conditions/:conditionId/reopen': record((f) => ({
    params: { submissionId: f.applicationId, conditionId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/variations': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { reason: 'Probe.', awardMinor: 100, payments: [] },
  })),
  'POST /console/submissions/:submissionId/variations/:variationId/approve': record((f) => ({
    params: { submissionId: f.applicationId, variationId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/variations/:variationId/reject': record((f) => ({
    params: { submissionId: f.applicationId, variationId: f.applicationId },
    json: { reasonCode: 'other' },
  })),
  'POST /console/submissions/:submissionId/variations/:variationId/withdraw': record((f) => ({
    params: { submissionId: f.applicationId, variationId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/variations/:variationId/apply': record((f) => ({
    params: { submissionId: f.applicationId, variationId: f.applicationId },
  })),
  // What was first agreed, what is agreed now and what happened.
  'GET /console/submissions/:submissionId/terms': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'PUT /console/submissions/:submissionId/dates': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { startsOn: '2027-01-01', endsOn: '2027-12-31', startedOn: null, endedOn: null },
  })),
  'POST /console/submissions/:submissionId/new-dates': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { startsOn: '2027-01-01', endsOn: '2028-06-30', reason: 'Probe.' },
  })),
  'PUT /console/submissions/:submissionId/progress-reports/:reportId/due-date': record((f) => ({
    params: { submissionId: f.applicationId, reportId: f.applicationId },
    json: { dueOn: '2028-01-31', reason: 'Probe.' },
  })),
  'POST /console/submissions/:submissionId/close': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { underspendMinor: 0 },
  })),
  'GET /console/submissions/:submissionId/history': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'GET /console/submissions/:submissionId/lifecycle': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/lifecycle/status': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { status: 'completed', effectiveOn: '2027-01-01' },
  })),
  'POST /console/submissions/:submissionId/lifecycle/roles': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { role: 'case_officer', membershipId: f.applicationId, startsOn: '2027-01-01' },
  })),
  'POST /console/submissions/:submissionId/lifecycle/roles/:roleId/end': record((f) => ({
    params: { submissionId: f.applicationId, roleId: f.applicationId },
    json: { endsOn: '2027-01-01' },
  })),
  'GET /console/submissions/:submissionId/fields': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'PUT /console/submissions/:submissionId/fields': record((f) => ({
    params: { submissionId: f.applicationId },
    json: { values: {} },
  })),
  'GET /console/submissions/:submissionId/flow': record((f) => ({
    params: { submissionId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/stage-moves/:moveId/approve': record((f) => ({
    params: { submissionId: f.applicationId, moveId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/stage-moves/:moveId/reject': record((f) => ({
    params: { submissionId: f.applicationId, moveId: f.applicationId },
    json: { reasonCode: 'other' },
  })),
  'POST /console/submissions/:submissionId/stage-moves/:moveId/withdraw': record((f) => ({
    params: { submissionId: f.applicationId, moveId: f.applicationId },
  })),
  'POST /console/submissions/:submissionId/stage-moves/:moveId/complete': record((f) => ({
    params: { submissionId: f.applicationId, moveId: f.applicationId },
  })),
  'GET /portal/applications/:applicationId/agreement': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'POST /portal/applications/:applicationId/agreement/accept': record((f) => ({
    params: { applicationId: f.applicationId },
    json: { confirm: true },
  })),
  'GET /portal/applications/:applicationId/spend': record((f) => ({
    params: { applicationId: f.applicationId },
  })),
  'PUT /portal/applications/:applicationId/spend': record((f) => ({
    params: { applicationId: f.applicationId },
    json: { lines: [] },
  })),

  // Data out.
  'GET /console/exports/360giving': list((f) => ({ query: { roundId: f.roundId } })),
  'GET /console/exports/360giving/publisher': list(() => ({})),
  'PUT /console/exports/360giving/publisher': own(OWN_FUNDER),
  'GET /console/warehouse/snapshot': list(() => ({})),
  'POST /console/list-downloads': own(OWN_FUNDER),

  // People and organisations, read by staff.
  'GET /console/organisations': list(() => ({ query: { search: 'Eastmere' } })),
  'GET /console/organisations/:organisationId': record((f) => ({
    params: { organisationId: f.organisationId },
  })),
  'GET /console/people/:personId': record((f) => ({ params: { personId: f.personId } })),
  'GET /console/people/:personId/fields': record((f) => ({ params: { personId: f.personId } })),
  'PUT /console/people/:personId/fields': record((f) => ({
    params: { personId: f.personId },
    json: { values: {} },
  })),
  'GET /console/organisations/:organisationId/fields': record((f) => ({
    params: { organisationId: f.organisationId },
  })),
  'PUT /console/organisations/:organisationId/fields': record((f) => ({
    params: { organisationId: f.organisationId },
    json: { values: {} },
  })),

  // Settings and team.
  'GET /console/settings': list(() => ({})),
  'PUT /console/settings': own(OWN_FUNDER),
  'GET /console/settings/wording': list(() => ({})),
  'PUT /console/settings/wording': own(OWN_FUNDER),
  'GET /console/settings/navigation': list(() => ({})),
  'PUT /console/settings/navigation': own(OWN_FUNDER),
  'GET /console/settings/custom-fields': list(() => ({})),
  'GET /console/form-field-library': list(() => ({})),
  'PUT /console/settings/custom-fields': own(OWN_FUNDER),
  'GET /console/settings/theme': list(() => ({})),
  'PUT /console/settings/theme': own(OWN_FUNDER),
  'PUT /console/settings/theme/tokens': own(OWN_FUNDER),
  'DELETE /console/settings/theme/tokens': own(OWN_FUNDER),
  'PUT /console/settings/theme/logo': own(OWN_FUNDER),
  'DELETE /console/settings/theme/logo': own(OWN_FUNDER),
  'GET /console/settings/portal-css': list(() => ({})),
  'PUT /console/settings/portal-css/draft': own(OWN_FUNDER),
  'DELETE /console/settings/portal-css/draft': own(OWN_FUNDER),
  'PUT /console/settings/portal-css': own(OWN_FUNDER),
  'DELETE /console/settings/portal-css': own(OWN_FUNDER),
  'GET /console/settings/embed-origins': list(() => ({})),
  'POST /console/settings/embed-origins': own(OWN_FUNDER),
  'DELETE /console/settings/embed-origins/:originId': record((f) => ({
    params: { originId: f.embedOriginId },
  })),
  'GET /console/settings/modules': list(() => ({})),
  'PATCH /console/settings/modules': own(OWN_FUNDER),
  'GET /console/settings/currencies': list(() => ({})),
  'PUT /console/settings/currencies': own(OWN_FUNDER),
  'GET /console/exchange-rates': list(() => ({})),
  'POST /console/exchange-rates': own(OWN_FUNDER),
  'GET /console/award-currencies': list(() => ({})),
  'GET /console/team': list(() => ({})),
  'POST /console/team/invitations': own(OWN_FUNDER),
  'DELETE /console/team/invitations/:invitationId': record((f) => ({
    params: { invitationId: f.invitationId },
  })),
  'PUT /console/team/members/:membershipId/roles': record((f) => ({
    params: { membershipId: f.reviewerMembershipId },
    json: { roles: ['tenant_admin'] },
  })),
  'POST /console/team/members/:membershipId/suspend': record((f) => ({
    params: { membershipId: f.reviewerMembershipId },
  })),
  'POST /console/team/members/:membershipId/reinstate': record((f) => ({
    params: { membershipId: f.reviewerMembershipId },
  })),
  'DELETE /console/team/members/:membershipId': record((f) => ({
    params: { membershipId: f.reviewerMembershipId },
  })),
  // Bringing data in from another system.
  'GET /console/imports': list(() => ({})),
  'GET /console/import-setup': list(() => ({ query: { kind: 'applications' } })),
  'POST /console/import-sources': own(OWN_FUNDER),
  'PUT /console/import-sources/:sourceId': record((f) => ({
    params: { sourceId: f.importSourceId },
    json: { name: 'Probe' },
  })),
  'DELETE /console/import-sources/:sourceId': record((f) => ({
    params: { sourceId: f.importSourceId },
  })),
  'PUT /console/import-matchings': record((f) => ({
    json: { ...matching, sourceId: f.importSourceId },
  })),
  'DELETE /console/import-matchings/:matchingId': record((f) => ({
    params: { matchingId: f.importMatchingId },
  })),

  // The Field App. The walk has no phone or send of the first funder's, so an
  // id of another of its records stands in: neither may answer.
  'GET /console/field-overview': list(() => ({})),
  'GET /console/field-work': list(() => ({})),
  'GET /console/my-phones': list(() => ({})),
  'POST /console/my-phones': own('Sets up a phone for the caller.'),
  'POST /console/my-phones/:deviceId/check-in': record((f) => ({
    params: { deviceId: f.assignmentId },
  })),
  'POST /console/my-phones/:deviceId/stop': record((f) => ({
    params: { deviceId: f.assignmentId },
  })),
  'GET /console/field-phones': list(() => ({})),
  'POST /console/field-phones/:deviceId/stop': record((f) => ({
    params: { deviceId: f.assignmentId },
  })),
  'POST /console/field-packets': record((f) => ({
    json: { deviceId: f.assignmentId, kind: 'assure.visit', recordId: f.applicationId },
  })),
  'POST /console/field-packets/:packetId/remove': record((f) => ({
    params: { packetId: f.assignmentId },
  })),
  'POST /console/field-packets/:packetId/files': record((f) => ({
    params: { packetId: f.assignmentId },
    file: { name: 'probe.pdf', bytes: accountsPdf() },
  })),
  'POST /console/field-packets/:packetId/submission': record((f) => ({
    params: { packetId: f.assignmentId },
    json: {
      sendId: f.assignmentId,
      capturedAt: '2030-01-01T09:00:00.000Z',
      answers: { findings: 'Probe.' },
      photos: [],
    },
  })),
  'GET /console/field-sends': list(() => ({ query: { whose: 'everyone' } })),
  'GET /console/field-sends/:submissionId': record((f) => ({
    params: { submissionId: f.assignmentId },
  })),
  'POST /console/field-sends/:submissionId/settle': record((f) => ({
    params: { submissionId: f.assignmentId },
    json: { choices: {} },
  })),
  'POST /console/field-sends/:submissionId/discard': record((f) => ({
    params: { submissionId: f.assignmentId },
  })),
  'GET /console/field-settings': list(() => ({})),
  'PUT /console/field-settings': own(OWN_FUNDER),

  // Changes agents proposed. An id of another of the first funder's records
  // stands in; two funders' proposals are tested route by route in
  // apps/api/src/modules/connect-proposals.integration.test.ts.
  'GET /console/agent-proposals/overview': list(() => ({})),
  'GET /console/agent-proposals': list(() => ({})),
  'GET /console/agent-proposals/:proposalId': record((f) => ({
    params: { proposalId: f.assignmentId },
  })),
  'POST /console/agent-proposals/:proposalId/decision': record((f) => ({
    params: { proposalId: f.assignmentId },
    json: { decision: 'make' },
  })),
  'POST /console/agent-proposals/:proposalId/withdraw': record((f) => ({
    params: { proposalId: f.assignmentId },
  })),
  'GET /console/agent-proposal-settings': list(() => ({})),
  'PUT /console/agent-proposal-settings': own(OWN_FUNDER),

  // Emergency access. Nobody in the first funder has any open.
  'GET /console/break-glass': list(() => ({})),
  'POST /console/break-glass': record((f) => ({
    json: {
      recordType: 'cases.case',
      recordId: f.applicationId,
      reasonCode: 'risk_to_life',
      reasonText: 'Probe of a record that is not theirs.',
    },
  })),
  'GET /console/break-glass-reviews': list(() => ({})),
  'GET /console/break-glass-reviews/:grantId': record((f) => ({
    params: { grantId: f.assignmentId },
  })),
  'POST /console/break-glass-reviews/:grantId': record((f) => ({
    params: { grantId: f.assignmentId },
    json: { outcome: 'justified' },
  })),
  'GET /console/unreached-records': list(() => ({})),
  'POST /console/unreached-records/hand-on': record((f) => ({
    json: {
      recordType: 'cases.case',
      recordId: f.applicationId,
      toMemberId: f.reviewerMembershipId,
    },
  })),

  // Case Management. No persona in the walk works on cases, and the first
  // funder has none, so these are here for the 401 and 403 checks and for the
  // day one does. An id of another of the first funder's records stands in.
  // Two funders with cases, and two people in one funder, are tested against
  // each route in apps/api/src/modules/cases.integration.test.ts.
  'GET /console/case-overview': list(() => ({})),
  'GET /console/cases': list(() => ({ query: { q: 'Probe' } })),
  'GET /console/case-clients': list(() => ({ query: { q: 'Probe' } })),
  'POST /console/case-look-ups': list(() => ({
    json: { reference: '', name: 'Probe Person', bornOn: null },
  })),
  'GET /console/case-options': list(() => ({})),
  'GET /console/case-lists': list(() => ({})),
  'GET /console/case-referrals': list(() => ({})),
  'GET /console/case-figures': list(() => ({})),
  'GET /console/case-figure-lists': list(() => ({})),
  'GET /console/case-settings': list(() => ({})),
  'PUT /console/case-settings': own(OWN_FUNDER),
  'GET /console/case-set-up-choices': list(() => ({})),
  'GET /console/case-services': list(() => ({})),
  'POST /console/case-services': own(OWN_FUNDER),
  'PUT /console/case-services/:serviceId': record((f) => ({
    params: { serviceId: f.programmeId },
    json: caseService,
  })),
  'GET /console/case-assessment-forms': list(() => ({})),
  'POST /console/case-assessment-forms': own(OWN_FUNDER),
  'GET /console/case-assessment-forms/:formId': record((f) => ({
    params: { formId: f.formVersionId },
  })),
  'PUT /console/case-assessment-forms/:formId': record((f) => ({
    params: { formId: f.formVersionId },
    json: { name: 'Probe', purpose: '', inUse: true },
  })),
  'PUT /console/case-assessment-forms/:formId/draft': record((f) => ({
    params: { formId: f.formVersionId },
    json: { definition: budgetForm },
  })),
  'POST /console/case-assessment-forms/:formId/publish': record((f) => ({
    params: { formId: f.formVersionId },
  })),
  'POST /console/cases': record((f) => ({
    json: {
      clientId: f.personId,
      client: null,
      serviceId: f.programmeId,
      referredOn: '2026-01-05',
      ...caseReferral,
      formResponseId: null,
    },
  })),
  'GET /console/cases/:caseId': record(aCase),
  'GET /console/cases/:caseId/notes': record(aCase),
  'GET /console/cases/:caseId/history': record(aCase),
  'GET /console/cases/:caseId/copy': record(aCase),
  'GET /console/cases/:caseId/assessments/:assessmentId': record((f) => ({
    params: { caseId: f.applicationId, assessmentId: f.assignmentId },
  })),
  'GET /console/cases/:caseId/documents/:documentId/file': record((f) => ({
    params: { caseId: f.applicationId, documentId: f.fileId },
  })),
  'PUT /console/cases/:caseId/details': record((f) => ({
    ...aCase(f),
    json: { ...caseReferral, reviewOn: null },
  })),
  'PUT /console/cases/:caseId/client': record((f) => ({ ...aCase(f), json: caseClient })),
  'POST /console/cases/:caseId/move': record((f) => ({
    ...aCase(f),
    json: { to: 'open', on: '2026-01-05', reason: null },
  })),
  'POST /console/cases/:caseId/close': record((f) => ({
    ...aCase(f),
    json: { on: '2026-01-05', reason: 'done', summary: 'Probe.', outcomes: [] },
  })),
  'POST /console/cases/:caseId/service': record((f) => ({
    ...aCase(f),
    json: { serviceId: f.programmeId },
  })),
  'POST /console/cases/:caseId/people': record((f) => ({
    ...aCase(f),
    json: { kind: 'named', memberId: f.reviewerMembershipId, teamId: null },
  })),
  'DELETE /console/cases/:caseId/people/:accessId': record((f) => ({
    params: { caseId: f.applicationId, accessId: f.assignmentId },
  })),
  'POST /console/cases/:caseId/restriction': record((f) => ({
    ...aCase(f),
    json: { restricted: false, reason: 'other' },
  })),
  'POST /console/cases/:caseId/erase': record((f) => ({ ...aCase(f), json: { confirm: true } })),
  'POST /console/cases/:caseId/copy-requests/:requestId': record((f) => ({
    params: { caseId: f.applicationId, requestId: f.assignmentId },
    json: { release: true, exemption: null },
  })),
  'POST /console/cases/:caseId/notes': record((f) => ({
    ...aCase(f),
    json: {
      kind: 'note',
      happenedAt: '2026-01-05T09:00:00.000Z',
      minutes: null,
      body: 'Probe.',
      withClient: false,
      namesOthers: false,
      correctsId: null,
    },
  })),
  'POST /console/cases/:caseId/goals': record((f) => ({ ...aCase(f), json: caseGoal })),
  'PUT /console/cases/:caseId/goals/:goalId': record((f) => ({
    params: { caseId: f.applicationId, goalId: f.assignmentId },
    json: caseGoal,
  })),
  'POST /console/cases/:caseId/goals/:goalId/actions': record((f) => ({
    params: { caseId: f.applicationId, goalId: f.assignmentId },
    json: caseAction,
  })),
  'PUT /console/cases/:caseId/actions/:actionId': record((f) => ({
    params: { caseId: f.applicationId, actionId: f.assignmentId },
    json: caseAction,
  })),
  'POST /console/cases/:caseId/appointments': record((f) => ({
    ...aCase(f),
    json: caseAppointment(f),
  })),
  'PUT /console/cases/:caseId/appointments/:appointmentId': record((f) => ({
    params: { caseId: f.applicationId, appointmentId: f.assignmentId },
    json: caseAppointment(f),
  })),
  'POST /console/cases/:caseId/flags': record((f) => ({ ...aCase(f), json: caseFlag })),
  'PUT /console/cases/:caseId/flags/:flagId': record((f) => ({
    params: { caseId: f.applicationId, flagId: f.assignmentId },
    json: caseFlag,
  })),
  'POST /console/cases/:caseId/flags/:flagId/end': record((f) => ({
    params: { caseId: f.applicationId, flagId: f.assignmentId },
    json: { note: 'Probe.' },
  })),
  'POST /console/cases/:caseId/assessments': record((f) => ({
    ...aCase(f),
    json: { formId: f.formVersionId, doneOn: '2026-01-05' },
  })),
  'PUT /console/cases/:caseId/assessments/:assessmentId': record((f) => ({
    params: { caseId: f.applicationId, assessmentId: f.assignmentId },
    json: { doneOn: '2026-01-05', answers: {}, finish: false },
  })),
  'POST /console/cases/:caseId/files': record((f) => ({
    ...aCase(f),
    file: { name: 'probe.pdf', bytes: accountsPdf() },
  })),
  'POST /console/cases/:caseId/documents': record((f) => ({
    ...aCase(f),
    json: { fileId: f.fileId, title: 'Probe', kind: 'other' },
  })),
  'DELETE /console/cases/:caseId/documents/:documentId': record((f) => ({
    params: { caseId: f.applicationId, documentId: f.fileId },
  })),
  'GET /console/audit-events': list((f) => ({ query: { entityId: f.programmeId } })),
};

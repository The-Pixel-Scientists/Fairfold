// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Requests whose contracts check more than their schemas can say, such as
// "give one of these, not both". Each entry gives only the fields that need
// it: the rest are made from the schema. An `undefined` leaves a field out.

import { defaultCaseLists } from '@pixel-scientists/cases/contracts';
import { defaultTokens } from '@pixel-scientists/domain/platform';
import { shippedDcaSettings } from '@pixel-scientists/dca/contracts';
import { shippedOwedSettings, startingLayout } from '@pixel-scientists/finance/contracts';
import { shippedFundraisingSettings } from '@pixel-scientists/fundraising/contracts';
import { shippedFundTypes } from '@pixel-scientists/funds/contracts';
import { registerDefaults } from '@pixel-scientists/governance/contracts';
import {
  shippedChangeKinds,
  shippedDecisionReasons,
  shippedRules,
} from '@pixel-scientists/grants/contracts';
import { suggestedSettings as suggestedRecruitment } from '@pixel-scientists/people/contracts';
import { suggestedSettings } from '@pixel-scientists/volunteers/contracts';

import { openGrant } from './missing.ts';
import type { ByHand } from './requests.ts';

const ONE = '0190f0a0-0000-7000-8000-0000000000f1';
const TWO = '0190f0a0-0000-7000-8000-0000000000f2';
/** Joined as it runs, so nothing here looks like a real key to a scanner. */
const SERVICE_KEY = ['0123456789abcdef'.repeat(2), 'us21'].join('-');

/** A month that has finished, and is recent enough to count. */
const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const lastYear = `${String(new Date().getUTCFullYear() - 1)}-06`;

const oneOf =
  (part: 'query' | 'body', ...left: string[]): ByHand =>
  () => ({ [part]: Object.fromEntries(left.map((name) => [name, undefined])) });
const body =
  (fields: Readonly<Record<string, unknown>>): ByHand =>
  () => ({ body: fields });

const form = body({
  respondents: 'anonymous',
  opensAt: null,
  closesAt: '2030-02-15T09:00:00Z',
});
const framework = body({
  outcomes: { [ONE]: { name: 'Probe', description: '' } },
  indicators: {
    [TWO]: {
      outcomeId: ONE,
      name: 'Probe',
      unit: 'people',
      unitLabel: '',
      direction: 'increase',
      aggregation: 'latest',
    },
  },
});
const segment: ByHand = (idFor) => ({
  body: { filters: { [ONE]: { field: 'list', operator: 'eq', value: idFor('listId') } } },
});
const report = body({
  measures: { [ONE]: 'count' },
});
const dashboard = body({ sharedWith: 'team' });
const delegation = body({ holderKind: 'role', holder: 'programme_manager' });
const period = body({ startsOn: '2040-04-01', endsOn: '2041-03-31' });
const evidence = body({ status: 'seen', seenOn: '2026-04-01', expiresOn: '2029-04-01' });
const shift = body({ startsAt: '2030-04-01T09:00:00Z', endsAt: '2030-04-01T12:00:00Z' });
const vacancy: ByHand = (idFor) => ({
  body: {
    title: 'Probe',
    closesAt: '2030-02-15T09:00:00Z',
    contractId: idFor('jobContractId'),
    documents: [{ itemId: idFor('jobDocumentId'), required: false }],
  },
});
const feed = body({
  target: { project: 'probe-project', dataset: 'probe' },
  credential: { kind: 'hosting' },
});
const figureSource = {
  name: 'Probe',
  table: 'probe',
  idColumn: 'organisation_id',
  dateColumn: null,
  figures: [{ column: 'probe', label: 'Probe', help: '', type: 'number', options: [] }],
  schedule: 'daily',
};
const newSource: ByHand = (idFor) => ({
  body: { ...figureSource, record: 'organisation', feedId: idFor('feedId') },
});
const payment = (idFor: (name: string) => string) => ({
  id: idFor('paymentId'),
  dueOn: '2030-01-15',
  amountMinor: 1000,
  basis: 'liability',
  paidOn: null,
});
// Another funder's way of paying is refused before the amount is looked for.
const paidIn = body({ paidOn: '2026-02-03', amountMinor: 100, methodId: null });
const project = body({ kindKey: 'research', stageKey: 'planned', activityKey: null });
const spending = body({ categoryKey: 'travel' });
const support = body({ kindKey: 'advice' });
const campaign = body({ kindKey: 'appeal' });
const ask = body({ kindKey: 'trust', stageKey: 'asked' });
const legacy = body({ stageKey: 'told' });
/** A gift comes from one promise, legacy or ask. */
const gift = body({ methodKey: 'transfer', legacyId: null, askId: null });
/** A made-up key for a payment service, put together here so that no scanner takes it for one. */
const sourceKey = {
  accountName: null,
  secret: ['sandbox', 'probe0123456789'].join('_'),
  practice: true,
};
const giftFile = body({ methodKey: 'transfer' });
const labels: ByHand = (idFor) => ({ body: { add: [idFor('labelId')], remove: undefined } });
const caseRecord: ByHand = (idFor) => ({
  body: { recordType: 'cases.case', recordId: idFor('caseId') },
});
const goal = body({ state: 'active' });
const action = body({ doneBy: 'staff', otherName: '' });
const appointment = body({ minutes: 60 });
const flag = body({ level: 'note' });
const service = body({ opensTo: 'everyone' });

export const requestsByHand: Readonly<Record<string, ByHand>> = {
  'POST /console/crm/email-files': (idFor) => ({ query: { partyIds: idFor('personId') } }),
  // Open grants data is the same for every funder, and is not read as a funder's own.
  'PUT /console/funding-map/organisations/:organisationId/matches': () => ({
    body: { grantId: openGrant.id },
  }),
  'GET /console/partnerships': oneOf('query', 'person'),
  'GET /console/documents': oneOf('query', 'programme', 'organisation'),
  'GET /console/exports/360giving': oneOf('query', 'programmeId'),
  'GET /console/event-attendance': oneOf('query', 'person'),
  'GET /console/forms/:formId/preview': () => ({ query: { audience: 'staff' } }),
  'POST /console/sso/providers/:providerId/domains': body({ domain: 'probe.example.org' }),
  'POST /console/warehouse/feeds': feed,
  'POST /console/warehouse/sources': newSource,
  'PUT /console/warehouse/sources/:sourceId': body(figureSource),
  'POST /console/field-packets': (idFor) => ({
    body: { kind: 'assure.visit', recordId: idFor('visitId') },
  }),
  // The phone makes the send's id itself.
  'POST /console/field-packets/:packetId/submission': body({ sendId: ONE, answers: {} }),
  'PUT /console/field-settings': body({ passcodeTries: 5 }),
  'POST /console/break-glass': caseRecord,
  'POST /console/unreached-records/hand-on': caseRecord,
  'POST /console/cases': body({ client: null }),
  'POST /console/case-look-ups': body({ reference: 'K7F-2QM', name: '' }),
  'POST /console/cases/:caseId/move': body({ to: 'waiting', reason: null }),
  'POST /console/cases/:caseId/close': body({ outcomes: [] }),
  'POST /console/cases/:caseId/people': body({ teamId: null }),
  'POST /console/cases/:caseId/restriction': body({ reason: 'safeguarding' }),
  'POST /console/cases/:caseId/erase': body({ confirm: true }),
  'POST /console/cases/:caseId/copy-requests/:requestId': body({ release: true, exemption: null }),
  'POST /console/cases/:caseId/goals': goal,
  'PUT /console/cases/:caseId/goals/:goalId': goal,
  'POST /console/cases/:caseId/goals/:goalId/actions': action,
  'PUT /console/cases/:caseId/actions/:actionId': action,
  'POST /console/cases/:caseId/appointments': appointment,
  'PUT /console/cases/:caseId/appointments/:appointmentId': appointment,
  'POST /console/cases/:caseId/flags': flag,
  'PUT /console/cases/:caseId/flags/:flagId': flag,
  'POST /console/case-services': service,
  'PUT /console/case-services/:serviceId': service,
  'PUT /console/case-settings': body({ lists: defaultCaseLists }),
  'POST /console/agent-proposals/:proposalId/decision': body({ decision: 'decline' }),
  // The same role back, so the next route still finds this member.
  'PUT /console/team/members/:membershipId/roles': body({ roles: ['analyst'] }),
  'PUT /console/warehouse/feeds/:feedId': feed,
  'POST /console/submissions/:submissionId/partners': oneOf('body', 'personId'),
  'POST /console/documents/links': (idFor) => ({
    body: { record: { submission: idFor('submissionId') }, url: 'https://probe.example.org/' },
  }),
  'POST /portal/applications/:applicationId/variation-requests': body({
    kind: 'other',
    reportId: undefined,
    proposedDueOn: undefined,
    proposedEndOn: undefined,
  }),
  'POST /console/submissions/:submissionId/messages/:messageId/changes': body({
    changes: [{ kind: 'other', summary: 'Synthetic' }],
  }),
  'PUT /console/programmes/:programmeId/area': body({ words: 'Probe', postcodes: ['NE'] }),
  'PUT /console/programmes/:programmeId/terms': body({ terms: 'Probe' }),
  'PUT /console/decision-reasons': body({ reasons: shippedDecisionReasons }),
  'PUT /console/rating-rules': body(shippedRules),
  'PUT /console/submissions/:submissionId/rating': body({
    rating: 'red',
    reason: 'Synthetic reason.',
    until: nextMonth,
  }),
  'PUT /console/change-kinds': body({ kinds: shippedChangeKinds }),
  'POST /console/submission-labels': labels,
  'PATCH /console/submissions/:submissionId/labels': labels,
  'POST /console/outcome-frameworks': framework,
  'PUT /console/outcome-frameworks/:frameworkId': framework,
  'POST /console/casework-figures': body({
    measure: 'closed',
    outcomeId: null,
    from: lastYear,
    to: lastYear,
  }),
  'POST /console/delegation-rules': delegation,
  'PUT /console/delegation-rules/:ruleId': delegation,
  'PUT /console/governance-settings': () => ({ body: registerDefaults }),
  'PUT /console/import-matchings': (idFor) => ({
    body: { kind: 'applications', sourceId: idFor('importSourceId') },
  }),
  'GET /console/bid-manager/funds': (idFor) => ({ query: { funder: idFor('funderId') } }),
  'GET /console/bid-manager/bids': (idFor) => ({
    query: { funder: idFor('funderId'), stage: idFor('bidStageId') },
  }),
  'POST /console/bid-manager/funders': body({ website: 'https://probe.example.org/' }),
  'PUT /console/bid-manager/funders/:funderId': body({ website: 'https://probe.example.org/' }),
  'POST /console/bid-manager/funders/:funderId/contacts': body({ newPerson: null }),
  'POST /console/bid-manager/funds': body({ link: 'https://probe.example.org/' }),
  'PUT /console/bid-manager/funds/:fundId': body({ link: 'https://probe.example.org/' }),
  'POST /console/bid-manager/bids': (idFor) => ({ body: { fundId: idFor('bidFundId') } }),
  'PUT /console/bid-manager/bids/:bidId': (idFor) => ({ body: { fundId: idFor('bidFundId') } }),
  'POST /console/bid-manager/bids/:bidId/move': (idFor) => ({
    body: { stageId: idFor('bidStageId'), reasonId: idFor('resultReasonId') },
  }),
  'PUT /console/bid-manager/bids/:bidId/question-order': (idFor) => ({
    body: { ids: [idFor('bidQuestionId')] },
  }),
  'PUT /console/bid-manager/bids/:bidId/result': (idFor) => ({
    body: { reasonId: idFor('resultReasonId') },
  }),
  'PUT /console/bid-manager/settings': body({ signOffOverMinor: null }),
  'PUT /console/organisation-profile': body({ website: 'https://probe.example.org/' }),
  'POST /console/organisation-profile/people': body({ newPerson: null }),
  // A code of the right shape that no funder gave.
  'POST /console/people/:personId/contact-stops': body({ purpose: null }),
  'POST /console/profile-shares/open': body({ code: '0'.repeat(20) }),
  'POST /console/payments/owed': body({ kindKey: 'unspent' }),
  'PUT /console/payments/owed/:owedId': body({ kindKey: 'unspent' }),
  'PUT /console/payments/owed-settings': () => ({ body: shippedOwedSettings }),
  'POST /console/mailing-service': body({ service: 'mailchimp', apiKey: SERVICE_KEY }),
  'PUT /console/mailing-service/key': body({ apiKey: SERVICE_KEY }),
  'POST /console/payments/accounts-link/sign-in/finish': () => ({
    body: { code: 'AB1', state: '1.bm90ZQ', companyId: '46' },
  }),
  'PUT /console/payments/accounts-link/settings': body({
    programmeCategoryId: null,
    fundCategoryId: null,
  }),
  'PUT /console/payments/accounts-link/mappings': body({ subject: 'owed_kind', key: 'unspent' }),
  'PUT /console/payments/accounts-link/codes': () => ({
    body: {
      currency: 'GBP',
      accounts: [{ code: '4000', name: 'Grants' }],
      banks: [],
      categories: [],
    },
  }),
  'PUT /console/payments/accounts-link/layout': () => ({ body: startingLayout('plain') }),
  'POST /console/payments/accounts-link/files': () => ({
    body: { upTo: '2027-01-31', records: null },
  }),
  'PUT /console/fund-settings': body({ types: shippedFundTypes }),
  'POST /console/projects': project,
  'PUT /console/projects/:projectId': project,
  'PUT /console/projects/:projectId/budget': body({
    lines: [{ categoryKey: 'travel', description: '', amountMinor: 1000 }],
  }),
  'POST /console/projects/:projectId/team': body({ roleKey: 'advice' }),
  'POST /console/projects/:projectId/partners': body({ roleKey: 'adviser' }),
  'POST /console/projects/:projectId/costs': spending,
  'POST /console/projects/:projectId/documents': body({ purchaseId: null, contractId: null }),
  'POST /console/purchases': spending,
  'PUT /console/purchases/:purchaseId': spending,
  'POST /console/supplier-contracts': spending,
  'PUT /console/supplier-contracts/:supplierContractId': spending,
  'POST /console/grantee-support': support,
  'PUT /console/grantee-support/:supportId': support,
  'PUT /console/activity-settings': () => ({ body: shippedDcaSettings }),
  // A figure is from a grant, or from a project of the funder's own.
  'POST /console/indicator-results': oneOf('body', 'projectId'),
  'POST /console/gifts': gift,
  'PUT /console/gifts/:giftId': gift,
  'POST /console/gift-imports/check': giftFile,
  'POST /console/gift-imports': giftFile,
  'POST /console/payment-sources': body({
    kind: 'gocardless',
    ...sourceKey,
    methodKey: 'transfer',
  }),
  'PUT /console/payment-sources/:paymentSourceId': body({ methodKey: 'transfer' }),
  'POST /console/payment-sources/:paymentSourceId/key': body(sourceKey),
  'POST /console/gift-payments/record': (idFor) => ({
    body: {
      payments: [
        {
          paymentId: idFor('giftPaymentId'),
          donorId: null,
          newDonor: null,
          promiseId: null,
          campaignId: null,
          fundId: null,
        },
      ],
    },
  }),
  'POST /console/gift-payments/leave-out': (idFor) => ({
    body: { paymentIds: [idFor('giftPaymentId')] },
  }),
  'POST /console/gift-payments/give-back': (idFor) => ({
    body: { paymentIds: [idFor('giftPaymentId')] },
  }),
  'POST /console/payment-files': body({ methodKey: 'transfer', claimsGiftAid: true }),
  'POST /console/promised-gifts': body({ kind: 'regular', methodKey: 'transfer', dates: [] }),
  'PUT /console/promised-gifts/:promiseId': body({
    kind: 'regular',
    methodKey: 'transfer',
    dates: [],
  }),
  'POST /console/legacies': legacy,
  'PUT /console/legacies/:legacyId': legacy,
  'POST /console/fundraising-campaigns': campaign,
  'PUT /console/fundraising-campaigns/:campaignId': campaign,
  'POST /console/fundraising-asks': ask,
  'PUT /console/fundraising-asks/:askId': ask,
  'POST /console/fundraising-asks/:askId/move': body({ stageKey: 'talking' }),
  'POST /console/gift-aid-declarations': body({
    postcode: 'SW1A 1AA',
    fromOn: null,
    confirmedOn: null,
  }),
  'PUT /console/gift-aid-declarations/:declarationId': body({ postcode: 'SW1A 1AA' }),
  'PUT /console/fundraising-settings': () => ({ body: shippedFundraisingSettings }),
  'POST /console/fund-periods': period,
  'GET /console/funds/:fundId/statement': () => ({
    query: { from: '2026-05-01', to: '2026-05-31' },
  }),
  // A share of what is held has no set sum.
  'POST /console/fund-charge-rules': body({ amountMinor: null }),
  // The last day of the charge's first month.
  'POST /console/funds/:fundId/charges/:fundChargeId/end': body({ endsOn: '2026-04-30' }),
  'PUT /console/fund-periods/:periodId': period,
  'POST /console/volunteering/shifts': shift,
  'PUT /console/volunteering/shifts/:shiftId': shift,
  'POST /console/volunteering/volunteers/:volunteerId/evidence': evidence,
  'PUT /console/volunteering/volunteers/:volunteerId/evidence/:evidenceId': evidence,
  'PUT /console/volunteering/settings': () => ({ body: suggestedSettings }),
  'POST /console/volunteering/volunteer-imports': (idFor) => ({
    body: {
      stageId: idFor('stageId'),
      rows: [
        {
          personId: idFor('personId'),
          newPerson: null,
          roleId: idFor('roleId'),
          sinceOn: '2026-04-01',
        },
      ],
    },
  }),
  // An event on one day ends after it starts (#729).
  'POST /console/membership/events': body({ startsTime: '09:00', endsTime: '10:00' }),
  'PUT /console/membership/events/:eventId': body({ startsTime: '09:00', endsTime: '10:00' }),
  'POST /console/membership/member-imports': (idFor) => ({
    body: {
      kind: 'person',
      rows: [
        {
          partyId: idFor('personId'),
          newPerson: null,
          gradeId: idFor('gradeId'),
          number: null,
          joinedOn: '2026-04-01',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
        },
      ],
    },
  }),
  'POST /console/membership/statements': (idFor) => ({
    body: {
      methodId: null,
      rows: [
        {
          memberId: idFor('memberId'),
          paidOn: '2026-04-01',
          amountMinor: 1,
          reference: 'Probe',
          owedMinor: 1,
        },
      ],
    },
  }),
  'POST /console/membership/charges/:chargeId/payments': paidIn,
  'POST /console/membership/charges/:chargeId/refunds': paidIn,
  'PUT /portal/membership/:memberId/directory': body({ link: 'https://probe.example.org/' }),
  'PUT /console/recruitment/settings': () => ({ body: suggestedRecruitment }),
  'POST /console/recruitment/vacancies': vacancy,
  'PUT /console/recruitment/vacancies/:vacancyId': vacancy,
  'PUT /console/recruitment/vacancies/:vacancyId/selection': (idFor) => ({
    body: {
      criteria: [
        {
          id: idFor('criterionId'),
          name: 'Probe',
          guidance: '',
          essential: true,
          atSift: true,
          atInterview: true,
          weight: 1,
        },
      ],
      panel: [{ membershipId: idFor('membershipId'), sifts: true, interviews: true }],
    },
  }),
  'PUT /console/recruitment/vacancies/:vacancyId/questions': (idFor) => ({
    body: {
      questions: [
        {
          id: idFor('questionId'),
          words: 'Probe',
          listenFor: '',
          criterionId: idFor('criterionId'),
        },
      ],
    },
  }),
  'PUT /portal/recruitment/applications/:candidateId/equality': body({
    consent: true,
    privacyNoticeVersion: '1.0',
  }),
  'POST /console/recruitment/candidates/moves': (idFor) => ({
    body: { stageId: idFor('jobStageId'), reasonId: idFor('jobReasonId') },
  }),
  'POST /console/recruitment/vacancies/:vacancyId/interviews': (idFor) => ({
    body: { stageId: idFor('jobStageId'), startsAt: '2030-04-01T09:00:00Z', minutes: 45 },
  }),
  'POST /console/crm/segments': segment,
  'PUT /console/crm/segments/:segmentId': segment,
  'POST /console/crm/imports': (idFor) => ({
    body: {
      mapping: [
        { column: 1, field: 'name' },
        { column: 2, field: 'legal_form' },
        { column: 3, field: 'address_line1' },
        { column: 4, field: 'town' },
        { column: 5, field: 'postcode' },
      ],
      sourceId: idFor('importSourceId'),
    },
  }),
  // A token of the right shape and age that no preview gave.
  'POST /console/crm/merges': body({
    carryOver: undefined,
    token: `${String(Math.floor(Date.now() / 1000))}.${'A'.repeat(43)}`,
  }),
  'POST /console/forms': form,
  'POST /console/feedback-templates/:templateId/forms': form,
  'PUT /console/forms/:formId/settings': form,
  'PUT /console/forms/:formId/watch': body({ howOften: 'daily' }),
  'PUT /console/form-responses/:responseId/follow-up': body({ followUp: 'in_hand' }),
  'PUT /console/form-responses/:responseId/place': body({ place: 'given_up' }),
  'POST /console/form-responses/:responseId/spam': body({ reason: 'automated' }),
  'POST /console/form-responses/lookup': body({ reference: 'A'.repeat(43) }),
  'POST /console/reports': report,
  'PUT /console/reports/:reportId': report,
  'POST /console/dashboards': dashboard,
  'PUT /console/dashboards/:dashboardId': dashboard,
  'PUT /console/reports/:reportId/schedule': body({ recipients: 'team' }),
  'POST /console/webhooks': body({
    url: 'https://probe.example.org/probe',
    eventTypes: ['grants.application_submitted.v1'],
  }),
  'PUT /console/webhooks/:webhookId': body({
    url: 'https://probe.example.org/probe',
    eventTypes: ['grants.application_submitted.v1'],
  }),
  'POST /console/agent-clients': body({ redirectUris: ['https://probe.example.org/probe'] }),
  'PUT /console/tasks/:taskId': body({ title: 'Probe' }),
  'PUT /console/settings/theme/tokens': body({ tokens: defaultTokens }),
  'PUT /console/rounds/:roundId/flow': (idFor) => ({
    body: {
      flow: {
        open: true,
        arrival: [],
        paths: [{ id: 'probe_path', from: 'any', to: idFor('stageId') }],
        actions: [
          {
            id: 'probe_owner',
            stage: idFor('stageId'),
            do: 'owner',
            member: idFor('membershipId'),
          },
          { id: 'probe_label', stage: idFor('stageId'), do: 'label', label: idFor('labelId') },
        ],
      },
    },
  }),
  'PUT /console/rounds/:roundId/task-templates': (idFor) => ({
    body: {
      templates: [
        {
          trigger: 'stage_entered',
          stageId: idFor('stageId'),
          title: 'Probe',
          dueDays: 1,
          assignTo: 'member',
          assigneeId: idFor('membershipId'),
        },
      ],
    },
  }),
  'PUT /portal/applications/:applicationId/monitoring': body({
    consent: true,
    privacyNoticeVersion: '1.0',
  }),
  'PUT /console/exports/360giving/publisher': body({
    funderIdentifier: 'GB-CHC-1234567',
    identifierPrefix: '360G-probe',
  }),
  'POST /console/crm/parties/:partyId/relationships': (idFor) => ({
    body: { kind: 'partner', organisationId: idFor('otherPartyId') },
  }),
  'POST /console/submissions/:submissionId/variations': (idFor) => ({
    body: { payments: [payment(idFor)] },
  }),
  'PUT /console/submissions/:submissionId/dates': body({
    startsOn: '2027-01-01',
    endsOn: '2027-12-31',
    startedOn: null,
    endedOn: null,
    original: undefined,
  }),
  'POST /console/submissions/:submissionId/new-dates': body({
    startsOn: '2027-01-01',
    endsOn: '2028-12-31',
  }),
  'PUT /console/submissions/:submissionId/fellowship': body({
    startsOn: '2030-01-15',
    endsOn: '2031-01-14',
  }),
  'PUT /console/submissions/:submissionId/payments': (idFor) => ({
    body: { payments: [payment(idFor)] },
  }),
  'PUT /console/submissions/:submissionId/conditions': (idFor) => ({
    body: {
      conditions: [{ id: idFor('conditionId'), title: 'Probe', paymentId: idFor('paymentId') }],
    },
  }),
  'PUT /console/rounds/:roundId/stages': (idFor) => ({
    body: { stages: [{ id: idFor('stageId'), name: 'Probe' }] },
  }),
  'PUT /console/stages/:stageId/rubric': (idFor) => ({
    body: { criteria: [{ id: idFor('criterionId'), label: 'Probe', weight: 1 }] },
  }),
  'PUT /portal/applications/:applicationId/spend': (idFor) => ({
    body: { lines: [{ id: idFor('budgetLineId'), actualMinor: 1000 }] },
  }),
  'POST /console/exchange-rates': body({ currency: 'EUR' }),
};

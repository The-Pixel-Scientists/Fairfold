// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's staff routes (ADR 0004): console only, over the
// whole tenant, each under one of the module's permissions. The acting
// member of staff always comes from the session.
//
// - Staff who view members read who they are, where they stand and what they
//   owe. Professional development is read under a permission of its own,
//   because what someone says they learned is theirs.
// - Staff who manage members add and change them, and lapse or record those
//   who leave. Accepting someone is another permission, with a recent
//   sign-in; where the organisation has two people agree, whoever asked
//   never decides.
// - Money, events and development reviews are each under their own.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { fileTypes } from '@pixel-scientists/domain/files';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import {
  decideReviewSchema,
  developmentPageSchema,
  developmentQuerySchema,
  developmentYearQuerySchema,
  developmentYearSchema,
  reviewInputSchema,
  reviewListSchema,
  reviewPoolInputSchema,
  reviewPoolSchema,
  reviewSchema,
} from './development.ts';
import {
  bookPlaceSchema,
  memberEventInputSchema,
  memberEventPageSchema,
  memberEventQuerySchema,
  memberEventSchema,
  recordAttendanceSchema,
} from './events.ts';
import {
  memberImportCheckedSchema,
  memberImportCheckSchema,
  memberImportSchema,
} from './imports.ts';
import {
  applicationInputSchema,
  applicationPageSchema,
  applicationQuerySchema,
  applicationSchema,
  decideApplicationSchema,
  doneSchema,
  gradeChangeSchema,
  leaveInputSchema,
  memberChangeSchema,
  memberChoicesSchema,
  memberIdsSchema,
  memberInputSchema,
  memberPageSchema,
  memberQuerySchema,
  memberSchema,
  organisationSearchSchema,
  organisationContactsSchema,
  organisationsFoundSchema,
  partyMembershipSchema,
  partyQuerySchema,
} from './members.ts';
import {
  chargeChangeSchema,
  chargeInputSchema,
  chargePageSchema,
  chargeQuerySchema,
  chargeSchema,
  payChargesSchema,
  paymentInputSchema,
  refundInputSchema,
  writeOffSchema,
} from './money.ts';
import { figuresQuerySchema, figuresSchema, overviewSchema } from './overview.ts';
import {
  keepingQuerySchema,
  keepingSchema,
  settingsInputSchema,
  settingsSchema,
} from './settings.ts';
import {
  statementCheckedSchema,
  statementCheckSchema,
  statementPaymentsSchema,
} from './statements.ts';

const base = { audience: 'console', module: 'membership', scope: 'tenant' } as const;
const read = { ...base, permission: 'membership.records.read' } as const;
const write = { ...base, permission: 'membership.records.manage' } as const;
const decide = { ...base, permission: 'membership.applications.decide', stepUp: true } as const;
const money = { ...base, permission: 'membership.money.manage' } as const;
const events = { ...base, permission: 'membership.events.manage' } as const;
const seeDevelopment = { ...base, permission: 'membership.development.read' } as const;
const review = { ...base, permission: 'membership.development.manage' } as const;
const configure = { ...base, permission: 'membership.settings.manage' } as const;

const member = { params: z.strictObject({ memberId: idSchema }) } as const;
const application = { params: z.strictObject({ applicationId: idSchema }) } as const;
const charge = { params: z.strictObject({ chargeId: idSchema }) } as const;
const event = { params: z.strictObject({ eventId: idSchema }) } as const;
const sample = { params: z.strictObject({ reviewId: idSchema }) } as const;

export const getMembershipOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/membership/overview',
  summary: 'Read what needs doing across membership, and how it stands now',
  responses: { 200: overviewSchema },
});

export const getMembershipFigures = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/membership/figures',
  summary: 'Read twelve months of members, money, renewals and events',
  query: figuresQuerySchema,
  responses: { 200: figuresSchema },
});

export const getMembershipSettings = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/membership/settings',
  summary: 'Read how membership is set up, or what Fairfold suggests before it is',
  responses: { 200: settingsSchema },
});

export const setUpMembership = defineRoute({
  ...configure,
  method: 'POST',
  path: '/console/membership/settings',
  summary: 'Set membership up from the suggested rules, grades and lists',
  responses: { 200: settingsSchema },
});

export const saveMembershipSettings = defineRoute({
  ...configure,
  method: 'PUT',
  refusesStale: true,
  path: '/console/membership/settings',
  summary: 'Change how membership is set up',
  body: settingsInputSchema,
  responses: { 200: settingsSchema },
});

export const countMembersToClear = defineRoute({
  ...configure,
  method: 'GET',
  path: '/console/membership/settings/keeping',
  summary: 'Count whose writing would be cleared if it were kept for so many years',
  query: keepingQuerySchema,
  responses: { 200: keepingSchema },
});

export const searchMembers = defineRoute({
  ...read,
  method: 'POST',
  path: '/console/membership/members/search',
  summary: 'List members by name, the search in the body',
  body: memberQuerySchema,
  responses: { 200: memberPageSchema },
});

export const getMemberChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/membership/choices',
  summary: 'List the grades, reasons and ways to pay a page chooses from',
  responses: { 200: memberChoicesSchema },
});

export const findOrganisationsToJoin = defineRoute({
  ...write,
  method: 'POST',
  path: '/console/membership/organisations/search',
  summary: 'Find organisations by name, to add one as a member',
  body: organisationSearchSchema,
  responses: { 200: organisationsFoundSchema },
});

export const listOrganisationContacts = defineRoute({
  ...read,
  params: z.strictObject({ organisationId: idSchema }),
  method: 'GET',
  path: '/console/membership/organisations/:organisationId/contacts',
  summary: "List an organisation's contacts, to choose who looks after its membership",
  responses: { 200: organisationContactsSchema },
});

export const addMembershipMember = defineRoute({
  ...write,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/members',
  summary: 'Add someone who is a member already, with their current term',
  body: memberInputSchema,
  responses: { 201: memberSchema },
});

export const checkMemberImport = defineRoute({
  ...write,
  method: 'POST',
  path: '/console/membership/member-imports/check',
  summary: 'Look for the members in a file on the shared record, and add nobody',
  body: memberImportCheckSchema,
  responses: { 200: memberImportCheckedSchema },
});

export const importMembers = defineRoute({
  ...write,
  method: 'POST',
  // Somebody with no email address could not be told from themselves in a file sent twice.
  idempotent: true,
  path: '/console/membership/member-imports',
  summary:
    'Add the members in a file, each with the term they are in, leaving out any already here',
  body: memberImportSchema,
  responses: { 201: doneSchema },
});

export const getMembershipMember = defineRoute({
  ...read,
  ...member,
  method: 'GET',
  path: '/console/membership/members/:memberId',
  summary: 'Read a member, recording the read',
  responses: { 200: memberSchema },
});

export const downloadMemberCertificate = defineRoute({
  ...read,
  ...member,
  method: 'GET',
  path: '/console/membership/members/:memberId/certificate',
  summary: "Download a member's certificate, recording the read",
  responses: { 200: { raw: ['application/pdf'] } },
});

export const updateMembershipMember = defineRoute({
  ...write,
  ...member,
  method: 'PUT',
  refusesStale: true,
  path: '/console/membership/members/:memberId',
  summary: "Change staff's note on a member and who looks after an organisation's membership",
  body: memberChangeSchema,
  responses: { 200: memberSchema },
});

export const changeMemberGrade = defineRoute({
  ...write,
  ...member,
  method: 'POST',
  path: '/console/membership/members/:memberId/grade',
  summary: 'Move a member to another grade from today',
  body: gradeChangeSchema,
  responses: { 200: memberSchema },
});

export const recordMemberLeaving = defineRoute({
  ...write,
  ...member,
  method: 'POST',
  path: '/console/membership/members/:memberId/leaving',
  summary: 'Record that a member left',
  body: leaveInputSchema,
  responses: { 200: memberSchema },
});

export const renewMembers = defineRoute({
  ...write,
  method: 'POST',
  path: '/console/membership/members/renewals',
  summary: 'Ask members for their next term, or renew it where it is free',
  body: memberIdsSchema,
  responses: { 200: doneSchema },
});

export const lapseMembers = defineRoute({
  ...write,
  method: 'POST',
  path: '/console/membership/members/lapses',
  summary: 'Lapse members whose term has ended',
  body: memberIdsSchema,
  responses: { 200: doneSchema },
});

export const getMembershipMemberHistory = defineRoute({
  ...read,
  ...member,
  method: 'GET',
  path: '/console/membership/members/:memberId/history',
  summary: "Read a member's own changes, newest first",
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const readPartyMembership = defineRoute({
  ...read,
  method: 'POST',
  path: '/console/membership/parties/search',
  summary: "Read one person's or organisation's membership, for their shared record",
  body: partyQuerySchema,
  responses: { 200: partyMembershipSchema },
});

export const searchMembershipApplications = defineRoute({
  ...read,
  method: 'POST',
  path: '/console/membership/applications/search',
  summary: 'List applications, longest waiting first, the search in the body',
  body: applicationQuerySchema,
  responses: { 200: applicationPageSchema },
});

export const addMembershipApplication = defineRoute({
  ...write,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/applications',
  summary: 'Add an application that arrived another way',
  body: applicationInputSchema,
  responses: { 201: applicationSchema },
});

export const getMembershipApplication = defineRoute({
  ...read,
  ...application,
  method: 'GET',
  path: '/console/membership/applications/:applicationId',
  summary: 'Read an application, recording the read',
  responses: { 200: applicationSchema },
});

export const askMembershipApproval = defineRoute({
  ...write,
  ...application,
  method: 'POST',
  path: '/console/membership/applications/:applicationId/approval',
  summary: 'Ask a colleague to approve an application',
  responses: { 200: applicationSchema },
});

export const takeBackMembershipApproval = defineRoute({
  ...write,
  ...application,
  method: 'DELETE',
  path: '/console/membership/applications/:applicationId/approval',
  summary: 'Take back a request for a colleague to approve an application',
  responses: { 200: applicationSchema },
});

export const decideMembershipApplication = defineRoute({
  ...decide,
  ...application,
  method: 'POST',
  path: '/console/membership/applications/:applicationId/decision',
  summary: 'Accept an application, or do not',
  body: decideApplicationSchema,
  responses: { 200: applicationSchema },
});

export const searchMembershipCharges = defineRoute({
  ...read,
  method: 'POST',
  path: '/console/membership/charges/search',
  summary: 'List what members owe and have paid, the search in the body',
  body: chargeQuerySchema,
  responses: { 200: chargePageSchema },
});

export const addMembershipCharges = defineRoute({
  ...money,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/charges',
  summary: 'Ask members for money that is not a subscription',
  body: chargeInputSchema,
  responses: { 201: doneSchema },
});

export const payMembershipCharges = defineRoute({
  ...money,
  method: 'POST',
  path: '/console/membership/charges/payments',
  summary: 'Record several amounts as paid in full on one day',
  body: payChargesSchema,
  responses: { 200: doneSchema },
});

export const checkStatement = defineRoute({
  ...money,
  method: 'POST',
  path: '/console/membership/statements/check',
  summary: 'Look for the members payments on a bank statement are from, and record nothing',
  body: statementCheckSchema,
  responses: { 200: statementCheckedSchema },
});

export const recordStatement = defineRoute({
  ...money,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/statements',
  summary: 'Record payments from a bank statement, each towards what its member owes',
  body: statementPaymentsSchema,
  responses: { 201: doneSchema },
});

export const writeOffMembershipCharges = defineRoute({
  ...money,
  method: 'POST',
  path: '/console/membership/charges/write-offs',
  summary: 'Write amounts off, with one reason for all of them',
  body: writeOffSchema,
  responses: { 200: doneSchema },
});

export const getMembershipCharge = defineRoute({
  ...read,
  ...charge,
  method: 'GET',
  path: '/console/membership/charges/:chargeId',
  summary: 'Read an amount and every payment against it',
  responses: { 200: chargeSchema },
});

export const changeMembershipCharge = defineRoute({
  ...money,
  ...charge,
  method: 'PUT',
  refusesStale: true,
  path: '/console/membership/charges/:chargeId',
  summary: 'Change an amount that is not settled',
  body: chargeChangeSchema,
  responses: { 200: chargeSchema },
});

export const cancelMembershipCharge = defineRoute({
  ...money,
  ...charge,
  method: 'DELETE',
  path: '/console/membership/charges/:chargeId',
  summary: 'Cancel an amount nobody has paid towards',
  responses: { 200: chargeSchema },
});

export const recordMembershipPayment = defineRoute({
  ...money,
  ...charge,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/charges/:chargeId/payments',
  summary: 'Record a payment towards an amount',
  body: paymentInputSchema,
  responses: { 201: chargeSchema },
});

export const refundMembershipCharge = defineRoute({
  ...money,
  ...charge,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/charges/:chargeId/refunds',
  summary: 'Record money given back',
  body: refundInputSchema,
  responses: { 201: chargeSchema },
});

export const takeBackMembershipPayment = defineRoute({
  ...money,
  params: z.strictObject({ chargeId: idSchema, paymentId: idSchema }),
  method: 'POST',
  path: '/console/membership/charges/:chargeId/payments/:paymentId/correction',
  summary: 'Take back a payment recorded by mistake',
  responses: { 200: chargeSchema },
});

export const getMembershipChargeHistory = defineRoute({
  ...read,
  ...charge,
  method: 'GET',
  path: '/console/membership/charges/:chargeId/history',
  summary: "Read an amount's own changes, newest first",
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const listMemberEvents = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/membership/events',
  summary: "List members' events, soonest first, or those past",
  query: memberEventQuerySchema,
  responses: { 200: memberEventPageSchema },
});

export const createMemberEvent = defineRoute({
  ...events,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/events',
  summary: 'Add an event for members',
  body: memberEventInputSchema,
  responses: { 201: memberEventSchema },
});

export const getMemberEvent = defineRoute({
  ...read,
  ...event,
  method: 'GET',
  path: '/console/membership/events/:eventId',
  summary: 'Read an event and who has a place',
  responses: { 200: memberEventSchema },
});

export const updateMemberEvent = defineRoute({
  ...events,
  ...event,
  method: 'PUT',
  refusesStale: true,
  path: '/console/membership/events/:eventId',
  summary: 'Change an event, its places and its prices',
  body: memberEventInputSchema,
  responses: { 200: memberEventSchema },
});

export const cancelMemberEvent = defineRoute({
  ...events,
  ...event,
  method: 'DELETE',
  path: '/console/membership/events/:eventId',
  summary: 'Cancel an event and every place on it',
  responses: { 200: memberEventSchema },
});

export const bookMemberPlace = defineRoute({
  ...events,
  ...event,
  method: 'POST',
  path: '/console/membership/events/:eventId/bookings',
  summary: 'Give a member a place',
  body: bookPlaceSchema,
  responses: { 200: memberEventSchema },
});

export const cancelMemberPlace = defineRoute({
  ...events,
  params: z.strictObject({ eventId: idSchema, bookingId: idSchema }),
  method: 'DELETE',
  path: '/console/membership/events/:eventId/bookings/:bookingId',
  summary: 'Cancel a place',
  responses: { 200: memberEventSchema },
});

export const recordMemberAttendance = defineRoute({
  ...events,
  ...event,
  method: 'POST',
  refusesStale: true,
  path: '/console/membership/events/:eventId/attendance',
  summary: 'Record who came',
  body: recordAttendanceSchema,
  responses: { 200: memberEventSchema },
});

export const searchMemberDevelopment = defineRoute({
  ...seeDevelopment,
  method: 'POST',
  path: '/console/membership/development/search',
  summary: 'List what members have logged in a year, the search in the body',
  body: developmentQuerySchema,
  responses: { 200: developmentPageSchema },
});

export const getMemberDevelopment = defineRoute({
  ...seeDevelopment,
  ...member,
  method: 'GET',
  path: '/console/membership/members/:memberId/development',
  summary: "Read a member's plan and activity for a year, recording the read",
  query: developmentYearQuerySchema,
  responses: { 200: developmentYearSchema },
});

export const downloadMemberEvidence = defineRoute({
  ...seeDevelopment,
  params: z.strictObject({ memberId: idSchema, fileId: idSchema }),
  method: 'GET',
  path: '/console/membership/members/:memberId/evidence/:fileId',
  summary: 'Download evidence a member added, recording the read',
  responses: { 200: { raw: fileTypes } },
});

export const listDevelopmentReviews = defineRoute({
  ...seeDevelopment,
  method: 'GET',
  path: '/console/membership/reviews',
  summary: 'List reviews of professional development, newest first',
  responses: { 200: reviewListSchema },
});

export const countReviewPool = defineRoute({
  ...review,
  method: 'POST',
  path: '/console/membership/reviews/pool',
  summary: 'Count the members a review would draw from',
  body: reviewPoolInputSchema,
  responses: { 200: reviewPoolSchema },
});

export const drawDevelopmentReview = defineRoute({
  ...review,
  method: 'POST',
  idempotent: true,
  path: '/console/membership/reviews',
  summary: 'Draw a sample of members and ask them for their record',
  body: reviewInputSchema,
  responses: { 201: reviewSchema },
});

export const getDevelopmentReview = defineRoute({
  ...seeDevelopment,
  ...sample,
  method: 'GET',
  path: '/console/membership/reviews/:reviewId',
  summary: 'Read a review and where each member in it stands',
  responses: { 200: reviewSchema },
});

export const decideDevelopmentReview = defineRoute({
  ...review,
  params: z.strictObject({ reviewId: idSchema, memberId: idSchema }),
  method: 'POST',
  refusesStale: true,
  path: '/console/membership/reviews/:reviewId/members/:memberId',
  summary: 'Say whether a member in a review has met it, or send it back',
  body: decideReviewSchema,
  responses: { 200: reviewSchema },
});

export const closeDevelopmentReview = defineRoute({
  ...review,
  ...sample,
  method: 'POST',
  path: '/console/membership/reviews/:reviewId/closing',
  summary: 'Close a review once everyone in it is decided',
  responses: { 200: reviewSchema },
});

export const membershipRoutes = {
  getMembershipOverview,
  getMembershipFigures,
  getMembershipSettings,
  setUpMembership,
  saveMembershipSettings,
  countMembersToClear,
  searchMembers,
  getMemberChoices,
  findOrganisationsToJoin,
  listOrganisationContacts,
  addMembershipMember,
  checkMemberImport,
  importMembers,
  getMembershipMember,
  downloadMemberCertificate,
  updateMembershipMember,
  changeMemberGrade,
  recordMemberLeaving,
  renewMembers,
  lapseMembers,
  getMembershipMemberHistory,
  readPartyMembership,
  searchMembershipApplications,
  addMembershipApplication,
  getMembershipApplication,
  askMembershipApproval,
  takeBackMembershipApproval,
  decideMembershipApplication,
  searchMembershipCharges,
  addMembershipCharges,
  payMembershipCharges,
  checkStatement,
  recordStatement,
  writeOffMembershipCharges,
  getMembershipCharge,
  changeMembershipCharge,
  cancelMembershipCharge,
  recordMembershipPayment,
  refundMembershipCharge,
  takeBackMembershipPayment,
  getMembershipChargeHistory,
  listMemberEvents,
  createMemberEvent,
  getMemberEvent,
  updateMemberEvent,
  cancelMemberEvent,
  bookMemberPlace,
  cancelMemberPlace,
  recordMemberAttendance,
  searchMemberDevelopment,
  getMemberDevelopment,
  downloadMemberEvidence,
  listDevelopmentReviews,
  countReviewPool,
  drawDevelopmentReview,
  getDevelopmentReview,
  decideDevelopmentReview,
  closeDevelopmentReview,
} as const;
